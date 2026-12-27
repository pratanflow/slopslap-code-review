import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { CONFIG, type Prisma, PrismaService } from '@slopslap/backend';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { loadConfig } from '../src/config/config.js';
import { configureApp } from '../src/configure-app.js';
import { percentile } from '../src/operations/day-metrics.js';
import { ExpiredRecords } from '../src/operations/expired-records.js';
import { MetricDays } from '../src/operations/metric-days.js';
import { alice, type GitHubProfile, readCookies, signIn } from './sign-in.js';

const bob: GitHubProfile = { id: 102, login: 'bob', email: 'bob@example.com' };
/** Two days after the first review of these tests. */
const NOW = new Date('2027-01-03T12:00:00Z');
const at = (time: string) => new Date(`2027-01-${time}Z`);

let app: INestApplication;
let prisma: PrismaService;
let pullRequestId: string;
let operator: string;
let count = 0;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(CONFIG)
    .useValue(loadConfig({ ...process.env, OPERATOR_GITHUB_IDS: String(bob.id) }))
    .compile();
  app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  prisma = app.get(PrismaService);
});

beforeEach(async () => {
  await prisma.metricDay.deleteMany();
  await prisma.availabilityCheck.deleteMany();
  await prisma.repository.deleteMany();
  await prisma.user.deleteMany();
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  operator = readCookies(await signIn(app, bob));
  const repository = { create: { githubId: '1', installationId: '555', owner: 'MARKER-owner', name: 'MARKER-name' } };
  ({ id: pullRequestId } = await prisma.pullRequest.create({ data: { number: 7, repository } }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
afterAll(() => app.close());

const get = (path: string, cookies = operator) => request(app.getHttpServer()).get(path).set('Cookie', cookies);
const metrics = async (days = 3) => (await get(`/operations/metrics?days=${days}`)).body;

/** Save a review that started at this time and ended as many seconds later. */
function save(time: string, seconds: number, data: Partial<Prisma.ReviewUncheckedCreateInput> = {}) {
  const createdAt = at(time);
  const finishedAt = new Date(createdAt.getTime() + seconds * 1000);
  const times = { createdAt, finishedAt, attempts: 1, status: 'completed' as const };
  return prisma.review.create({ data: { pullRequestId, headSha: 'a', ...times, ...data } });
}

type Step = [operation: string, start: string, seconds: number, more?: object];
const steps = (...all: Step[]) => ({
  create: all.map(([operation, start, seconds, more]) => {
    const startedAt = at(start);
    const finishedAt = new Date(startedAt.getTime() + seconds * 1000);
    return { attempt: 1, operation, outcome: 'succeeded', startedAt, finishedAt, ...more } as never;
  }),
});
const usage = (time: string, fields: object = {}) => ({
  generationId: `metrics-${++count}`,
  attempt: 1,
  stage: 'candidates' as const,
  promptVersion: 'candidates-1',
  requestedModel: 'lab/model',
  model: 'lab/model-1',
  provider: 'cloud',
  inputTokens: 100,
  outputTokens: 20,
  cost: 0.25,
  durationMs: 1,
  createdAt: at(time),
  ...fields,
});

describe('NFR-OBS-002: measure reviews and models', () => {
  it('counts outcomes by the day on which the review ended', async () => {
    await save('01T23:59:00', 30);
    await save('01T23:59:00', 60, { status: 'failed' });
    await save('03T09:00:00', 60, { status: 'partial', attempts: 2 });
    await save('03T09:00:00', 60, { status: 'cancelled', attempts: 0 });
    const none = { completed: 0, partial: 0, failed: 0, cancelled: 0 };

    const body = await metrics(4);
    expect(body.days).toEqual([
      // Before the first review, there is nothing to measure.
      { day: '2026-12-31', reviews: null },
      { day: '2027-01-01', reviews: { ...none, completed: 1 } },
      { day: '2027-01-02', reviews: { ...none, failed: 1 } },
      { day: '2027-01-03', reviews: { ...none, partial: 1, cancelled: 1 } },
    ]);
    expect(body).toMatchObject({
      reviews: { completed: 1, partial: 1, failed: 1, cancelled: 1 },
      completionRate: 1 / 3,
      retried: 1,
      // Three of them ran without a trace, so their failures are unknown rather than zero.
      untraced: 3,
    });
  });

  it('says that nothing was measured, instead of zero', async () => {
    const nothing = { count: 0, p50Ms: null, p95Ms: null };
    expect(await metrics(1)).toEqual({
      days: [{ day: '2027-01-03', reviews: null }],
      reviews: { completed: 0, partial: 0, failed: 0, cancelled: 0 },
      retried: 0,
      untraced: 0,
      completionRate: null,
      latency: nothing,
      wait: nothing,
      recovery: { ...nothing, late: 0 },
      steps: [],
      failures: [],
      usage: [],
    });
  });

  it('measures completed reviews, and also from the push that led to them', async () => {
    for (const seconds of [10, 20, 30, 400]) await save('03T09:00:00', seconds);
    await save('03T10:00:00', 50, { trace: steps(['debounce', '03T09:59:00', 60, { attempt: 0 }]) });
    await save('03T09:00:00', 9000, { status: 'failed' });
    const { id } = await save('03T09:00:00', 9000, { status: 'partial' });
    await save('03T09:00:00', 9000, { recoversId: id });

    expect(await metrics()).toMatchObject({
      latency: { count: 5, p50Ms: 30_000, p95Ms: 400_000 },
      wait: { count: 1, p50Ms: 110_000, p95Ms: 110_000 },
      // The recovery neither repairs the rate nor adds to it.
      completionRate: 5 / 7,
    });
  });

  it('shows which steps fail and why, once for each failure', async () => {
    const failed = (category: string, more = {}) => ({ outcome: 'failed', category, ...more });
    await save('03T09:00:00', 100, {
      trace: steps(
        ['context', '03T09:00:00', 2],
        ['verification', '03T09:00:02', 4],
        ['verification', '03T09:00:02', 8],
        ['verification', '03T09:00:02', 60, failed('inferenceUnavailable')],
        ['attempt', '03T09:00:00', 62, failed('inferenceUnavailable')],
        ['summary', '03T09:01:10', 1, { outcome: 'cancelled', attempt: 2 }],
      ),
    });
    // Its attempt failed without a failed step.
    await save('03T09:00:00', 100, { trace: steps(['attempt', '03T09:00:00', 5, failed('unexpected')]) });

    const { steps: measured, failures } = await metrics();
    expect(measured).toHaveLength(4);
    expect(measured).toEqual(
      expect.arrayContaining([
        { operation: 'context', succeeded: 1, failed: 0, cancelled: 0, averageMs: 2000 },
        { operation: 'verification', succeeded: 2, failed: 1, cancelled: 0, averageMs: 6000 },
        { operation: 'attempt', succeeded: 0, failed: 2, cancelled: 0, averageMs: null },
        { operation: 'summary', succeeded: 0, failed: 0, cancelled: 1, averageMs: null },
      ]),
    );
    expect(failures).toHaveLength(2);
    expect(failures).toEqual(
      expect.arrayContaining([
        { operation: 'verification', category: 'inferenceUnavailable', count: 1 },
        { operation: 'attempt', category: 'unexpected', count: 1 },
      ]),
    );
  });

  it('NFR-REL-007: measures from the last sign of a lost worker to the next one', async () => {
    const lost = { outcome: 'failed', category: 'interrupted' };
    const again = { attempt: 2 };
    await save('03T09:00:00', 200, { trace: steps(['attempt', '03T09:00:00', 10, lost], ['queue', '03T09:01:20', 5, again]) });
    await save('03T09:00:00', 900, { trace: steps(['attempt', '03T09:00:00', 10, lost], ['queue', '03T09:05:00', 11, again]) });
    // A step failed before its worker stopped. Both count.
    const unusable = { outcome: 'failed', category: 'unusable' };
    await save('03T09:00:00', 60, { trace: steps(['verification', '03T09:00:00', 5, unusable], ['attempt', '03T09:00:00', 10, lost]) });
    // An ordinary retry is not a recovery.
    const failed = { outcome: 'failed', category: 'unexpected' };
    await save('03T09:00:00', 900, { trace: steps(['attempt', '03T09:00:00', 10, failed], ['queue', '03T09:09:00', 1, again]) });

    const body = await metrics();
    expect(body.recovery).toEqual({ count: 2, p50Ms: 75_000, p95Ms: 301_000, late: 1 });
    expect(body.failures).toContainEqual({ operation: 'attempt', category: 'interrupted', count: 3 });
    expect(body.failures).toContainEqual({ operation: 'verification', category: 'unusable', count: 1 });
  });

  it('adds up what each model used, and says what is missing', async () => {
    const unknown = { inputTokens: null, outputTokens: null, cost: null };
    await save('01T09:00:00', 60, { status: 'failed', usage: { create: [usage('01T09:00:00')] } });
    await save('03T09:00:00', 60, {
      usage: { create: [usage('03T09:00:00', { inputTokens: 300 }), usage('03T09:00:00', unknown), usage('03T09:00:00', { stage: 'verification', promptVersion: 'verdict-1', cost: 2 })] },
    });

    const model = { requestedModel: 'lab/model', model: 'lab/model-1', provider: 'cloud' };
    expect((await metrics()).usage).toEqual([
      { ...model, stage: 'verification', promptVersion: 'verdict-1', requests: 1, inputTokens: 100, outputTokens: 20, uncounted: 0, cost: 2, unpriced: 0 },
      { ...model, stage: 'candidates', promptVersion: 'candidates-1', requests: 3, inputTokens: 400, outputTokens: 40, uncounted: 1, cost: 0.5, unpriced: 1 },
    ]);
  });

  it.each([
    [[], 0.95, null],
    [[7], 0.95, 7],
    [[4, 1, 3, 2], 0.5, 2],
    [Array.from({ length: 100 }, (_, index) => index + 1), 0.95, 95],
    [Array.from({ length: 20 }, (_, index) => index + 1), 0.95, 19],
  ])('uses a value that was measured as the percentile', (values, share, expected) => {
    expect(percentile(values, share)).toBe(expected);
  });
});

describe('NFR-OBS-002: keep the numbers after their records are gone', () => {
  it('shows the same totals after the traces expired and the repository was deleted', async () => {
    const trace = () =>
      steps(['debounce', '01T08:59:00', 60, { attempt: 0 }], ['context', '01T09:00:00', 2, { outcome: 'failed', category: 'githubUnavailable' }]);
    for (const status of ['completed', 'completed', 'partial', 'failed'] as const) {
      await save('01T09:00:00', 60, { status, trace: trace(), usage: { create: [usage('01T09:00:00')] } });
    }
    const before = await metrics();
    expect(before.reviews).toEqual({ completed: 2, partial: 1, failed: 1, cancelled: 0 });

    await Promise.all([1, 2].map(() => app.get(MetricDays).close(NOW)));
    await prisma.traceEvent.deleteMany();
    expect(await metrics()).toEqual(before);
    await prisma.repository.deleteMany();
    expect(await metrics()).toEqual(before);
    // Closing again does not replace the numbers.
    await app.get(MetricDays).close(new Date(NOW.getTime() + 86_400_000));
    expect((await metrics()).reviews).toEqual(before.reviews);
  });

  it('adds a saved day to a day that is measured now', async () => {
    await save('01T09:00:00', 60, { usage: { create: [usage('01T09:00:00')] } });
    await app.get(MetricDays).close(NOW);
    await save('03T09:00:00', 60, { usage: { create: [usage('03T09:00:00')] } });
    expect((await metrics()).usage).toMatchObject([{ requests: 2, cost: 0.5 }]);
  });

  it('saves a day one hour after it ended, with zeros if nothing happened', async () => {
    await save('01T09:00:00', 60);
    const saved = async (time: string) => {
      await app.get(MetricDays).close(at(time));
      return (await prisma.metricDay.findMany({ orderBy: { day: 'asc' } })).map(({ day }) => day.toISOString().slice(0, 10));
    };
    expect(await saved('02T00:59:59')).toEqual([]);
    expect(await saved('02T01:00:00')).toEqual(['2027-01-01']);
    expect(await saved('03T01:00:00')).toEqual(['2027-01-01', '2027-01-02']);
    expect((await metrics(2)).days[0]).toMatchObject({ day: '2027-01-02', reviews: { completed: 0 } });
  });
});

describe('NFR-OBS-005: expire operational records', () => {
  const DAY = 86_400_000;
  const after = (time: Date, days: number, ms = 0) => new Date(time.getTime() + days * DAY + ms);
  const expire = (now: Date) => app.get(ExpiredRecords).deleteExpired(now);

  it('deletes a trace and its alert after 14 days, and keeps the numbers', async () => {
    const { id } = await save('01T09:00:00', 60, { trace: steps(['attempt', '01T09:00:00', 60]) });
    const ended = at('01T09:01:00');
    const alert = { kind: 'blockedRoute', operation: 'attempt', category: 'unroutable', occurredAt: ended } as const;
    await prisma.alert.create({ data: { ...alert, reviewId: id, attempt: 1 } });
    await app.get(MetricDays).close(NOW);
    const before = await metrics();

    await expire(after(ended, 14, -1));
    expect((await get(`/operations/reviews/${id}`)).body.steps).toHaveLength(1);
    expect((await get('/operations/alerts')).body.alerts).toHaveLength(1);
    await expire(after(ended, 14));
    expect((await get(`/operations/reviews/${id}`)).body.steps).toEqual([]);
    expect((await get('/operations/alerts')).body.alerts).toEqual([]);
    expect(await metrics()).toEqual(before);
  });

  it('waits with a trace until its day is saved, but not longer than the numbers last', async () => {
    await save('01T09:00:00', 60, { trace: steps(['attempt', '01T09:00:00', 60]) });
    await expire(after(at('01T09:01:00'), 90, -1));
    expect(await prisma.traceEvent.count()).toBe(1);
    await expire(after(at('01T09:01:00'), 90));
    expect(await prisma.traceEvent.count()).toBe(0);
  });

  it('deletes the numbers 90 days after their day or minute ended, and does not measure them again', async () => {
    await save('01T09:00:00', 60);
    await app.get(MetricDays).close(NOW);
    const count = () => prisma.metricDay.count({ where: { day: at('01T00:00:00') } });
    await prisma.availabilityCheck.create({ data: { minute: at('01T23:59:00'), dashboard: true, reviews: true } });
    const end = after(at('02T00:00:00'), 90);
    await expire(after(end, 0, -1));
    expect([await count(), await prisma.availabilityCheck.count()]).toEqual([1, 1]);
    await expire(end);
    expect([await count(), await prisma.availabilityCheck.count()]).toEqual([0, 0]);
    // The saving of days looks back a little further.
    await app.get(MetricDays).close(end);
    expect(await count()).toBe(0);
  });

  it('deletes a security event after 90 days', async () => {
    await prisma.auditEvent.deleteMany();
    const occurredAt = at('01T09:00:00');
    await prisma.auditEvent.create({ data: { action: 'signIn', outcome: 'succeeded', occurredAt } });
    await expire(after(occurredAt, 90, -1));
    expect((await get('/operations/audit')).body.events).toHaveLength(1);
    await expire(after(occurredAt, 90));
    expect((await get('/operations/audit')).body.events).toEqual([]);
  });
});

describe('FR-EVAL-001: add up the reviews of a pull request', () => {
  const list = async () => (await get('/operations/pull-requests?days=30')).body.pullRequests;

  it('includes the tokens of failed attempts, and tells the kinds of reviews apart', async () => {
    const attempts = [usage('03T09:00:00', { inputTokens: 100, outputTokens: 0 }), usage('03T09:01:00', { inputTokens: 300, outputTokens: 0, attempt: 2 })];
    await save('03T08:00:00', 5, { trigger: 'event', status: 'cancelled' });
    const { id } = await save('03T09:00:00', 60, { trigger: 'event', status: 'partial', attempts: 2, usage: { create: attempts } });
    await save('03T09:10:00', 60, { trigger: 'manual', recoversId: id });
    await save('03T09:20:00', 60, { trigger: 'manual' });
    await save('03T09:30:00', 60, { trigger: 'event' });
    await save('03T09:40:00', 60, { trigger: 'event', headSha: 'b', status: 'running', finishedAt: null });

    expect(await list()).toEqual([
      {
        id: pullRequestId,
        lastReviewAt: '2027-01-03T09:40:00.000Z',
        reviews: { completed: 3, partial: 1, failed: 0, cancelled: 1, active: 1 },
        manual: 1,
        recoveries: 1,
        duplicates: 1,
        repeatedFindings: 0,
        requests: 2,
        inputTokens: 400,
        outputTokens: 0,
        cost: 0.5,
        isIncomplete: false,
      },
    ]);
  });

  it('marks totals with a missing value as incomplete', async () => {
    await save('03T09:00:00', 60, { usage: { create: [usage('03T09:00:00', { cost: null })] } });
    expect(await list()).toMatchObject([{ inputTokens: 100, cost: 0, isIncomplete: true }]);
  });

  it('counts findings that an earlier review reported about the same code', async () => {
    const report = (contextHash: string | null, ...findings: object[]) => ({
      create: {
        ...{ key: 'k', paths: [], gaps: [], unsupported: 0, promptVersion: 'x', contextHash },
        findings: {
          create: findings.map((changes, position) => {
            const { path = 'a.ts', category = 'logic', ...rest } = changes as Record<string, string>;
            return { position, kind: 'defect', outcome: 'valid', candidate: { location: { path }, category }, ...rest } as never;
          }),
        },
      },
    });
    const { id } = await save('03T09:00:00', 60, { bundles: report('h1', {}, { path: 'b.ts', outcome: 'invalid' }) });
    // The first one is known. The others differ in the category, in the file, or were never shown before.
    await save('03T09:10:00', 60, { bundles: report('h1', {}, { category: 'security' }, { path: 'c.ts' }, { path: 'b.ts' }) });
    await save('03T09:20:00', 60, { bundles: report('h2', {}) });
    await save('03T09:30:00', 60, { bundles: report(null, {}) });
    await save('03T09:40:00', 60, { bundles: report(null, {}) });
    await save('03T09:50:00', 60, { bundles: report('h1', {}), recoversId: id });

    expect(await list()).toMatchObject([{ repeatedFindings: 1 }]);
  });

  it('lists only pull requests with a review in the period, the last one first', async () => {
    const other = await prisma.pullRequest.create({
      data: { number: 8, repositoryId: (await prisma.repository.findFirstOrThrow()).id },
    });
    await save('01T09:00:00', 60);
    await save('02T13:00:00', 60, { pullRequestId: other.id });
    expect((await list()).map(({ id }: { id: string }) => id)).toEqual([other.id, pullRequestId]);
    const { body } = await get('/operations/pull-requests?days=1');
    expect(body.pullRequests.map(({ id }: { id: string }) => id)).toEqual([other.id]);
  });
});

describe('NFR-OBS-003: find the reviews that had a problem', () => {
  it('lists each one with the step that explains its last failure', async () => {
    const failed = (category: string, attempt = 1) => ({ outcome: 'failed', category, attempt });
    await save('03T08:00:00', 60, { trace: steps(['attempt', '03T08:00:00', 60]) });
    const step = await save('03T09:00:00', 60, {
      trace: steps(
        ['context', '03T09:00:00', 1, failed('githubUnavailable')],
        ['verification', '03T09:00:10', 5, failed('unusable', 2)],
        ['attempt', '03T09:00:09', 9, failed('unusable', 2)],
      ),
    });
    const lost = await save('03T10:00:00', 60, {
      trace: steps(['verification', '03T10:00:10', 5, failed('unusable')], ['attempt', '03T10:00:00', 60, failed('interrupted')]),
    });
    const later = await save('03T10:30:00', 60, {
      trace: steps(
        ['context', '03T10:30:00', 1, failed('githubUnavailable')],
        ['attempt', '03T10:31:00', 5, failed('unexpected', 2)],
      ),
    });
    const only = await save('03T11:00:00', 60, { trace: steps(['attempt', '03T11:00:00', 60, failed('unexpected')]) });

    const { reviews } = (await get('/operations/reviews')).body;
    expect(reviews.map(({ id, failure }: any) => [id, failure.operation, failure.category, failure.attempt])).toEqual([
      [only.id, 'attempt', 'unexpected', 1],
      [later.id, 'attempt', 'unexpected', 2],
      [lost.id, 'attempt', 'interrupted', 1],
      [step.id, 'verification', 'unusable', 2],
    ]);
  });
});

describe('FR-DASH-004: metrics are only for operators', () => {
  const paths = ['/operations/metrics?days=3', '/operations/pull-requests?days=30', '/operations/reviews'];

  it('hides them from everyone else, and tells the dashboard who may see them', async () => {
    const administrator = readCookies(await signIn(app, alice));
    for (const path of paths) {
      expect((await get(path)).status).toBe(200);
      expect((await get(path)).headers['cache-control']).toBe('no-store');
      expect((await get(path, administrator)).status).toBe(404);
      expect((await get(path, '')).status).toBe(404);
    }
    expect((await get('/me')).body.isOperator).toBe(true);
    expect((await get('/me', administrator)).body.isOperator).toBe(false);
  });

  it('NFR-OBS-004: contains no code, claims, revisions, or names', async () => {
    const candidate = { location: { path: 'MARKER.ts' }, category: 'MARKER', claim: 'MARKER' };
    const findings = { create: { position: 0, kind: 'defect' as const, outcome: 'valid' as const, candidate } };
    const bundles = { create: { key: 'k', paths: ['MARKER.ts'], gaps: [], unsupported: 0, promptVersion: 'x', findings } };
    const trace = steps(['context', '01T09:00:00', 2, { outcome: 'failed', category: 'unexpected' }]);
    await save('01T09:00:00', 60, { headSha: 'MARKER', bundles, trace, usage: { create: [usage('01T09:00:00')] } });
    await app.get(MetricDays).close(NOW);

    const answers = await Promise.all(paths.map(async (path) => (await get(path)).text));
    expect(answers.join() + JSON.stringify(await prisma.metricDay.findMany())).not.toContain('MARKER');
  });

  it.each(['', '?days=0', '?days=91', '?days=x', '?days=1&days=2'])('rejects the period "%s"', async (query) => {
    expect((await get(`/operations/metrics${query}`)).status).toBe(400);
    expect((await get(`/operations/pull-requests${query}`)).status).toBe(400);
  });
});
