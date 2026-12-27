import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { CONFIG, JsonLogger, type Prisma, PrismaService } from '@slopslap/backend';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { loadConfig } from '../src/config/config.js';
import { configureApp } from '../src/configure-app.js';
import { writeAlertEmail } from '../src/operations/alert-email.js';
import { AlertLoop } from '../src/operations/alert-loop.js';
import { AlertMailer } from '../src/operations/alert-mailer.js';
import { compare } from '../src/operations/availability.js';
import { alice, type GitHubProfile, readCookies, signIn } from './sign-in.js';

const bob: GitHubProfile = { id: 102, login: 'bob', email: 'bob@example.com' };
const NOW = new Date('2027-01-03T12:00:00Z');
const ago = (seconds: number) => new Date(NOW.getTime() - seconds * 1000);
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
const WEB_URL = 'http://localhost:3001';

let app: INestApplication;
let prisma: PrismaService;
let loop: AlertLoop;
let pullRequestId: string;
let operator: string;
const lines: string[] = [];

async function start(env: NodeJS.ProcessEnv) {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .setLogger(new JsonLogger('api', (line) => lines.push(line)))
    .overrideProvider(CONFIG)
    .useValue(loadConfig({ ...process.env, OPERATOR_GITHUB_IDS: String(bob.id), ...env }))
    .compile();
  const created = moduleRef.createNestApplication();
  configureApp(created);
  return created.init();
}

beforeAll(async () => {
  app = await start({
    RESEND_API_KEY: 'MARKER-key',
    ALERT_EMAIL_FROM: 'Slopslap <alerts@example.com>',
    ALERT_EMAIL_TO: 'one@example.com,two@example.com',
  });
  prisma = app.get(PrismaService);
  loop = app.get(AlertLoop);
});
beforeEach(async () => {
  await prisma.repository.deleteMany();
  await prisma.user.deleteMany();
  await prisma.availabilityCheck.deleteMany();
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  operator = readCookies(await signIn(app, bob));
  const repository = { create: { githubId: '1', installationId: '555', owner: 'MARKER-owner', name: 'MARKER-name' } };
  const pullRequest = { number: 7, repository };
  ({ id: pullRequestId } = await prisma.pullRequest.create({ data: pullRequest }));
  lines.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
afterAll(() => app.close());

interface Sent {
  key: string | null;
  email: { from: string; to: string[]; subject: string; text: string; html: string };
}

/** Replace Resend. Return the emails that it got. */
function stubResend(answer: () => Response | Promise<Response> = () => Response.json({ id: 'e1' })): Sent[] {
  const sent: Sent[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    expect(url).toBe('https://api.resend.com/emails');
    const headers = new Headers(init.headers);
    expect(headers.get('authorization')).toBe('Bearer MARKER-key');
    sent.push({ key: headers.get('idempotency-key'), email: JSON.parse(String(init.body)) });
    return answer();
  });
  return sent;
}

type Step = [operation: string, endedSecondsAgo: number, more?: object];
function save(steps: Step[], data: Partial<Prisma.ReviewUncheckedCreateInput> = {}) {
  const create = steps.map(([operation, seconds, more]) => {
    const step = { attempt: 1, outcome: 'failed', startedAt: ago(seconds + 1), finishedAt: ago(seconds) };
    return { operation, ...step, ...more } as never;
  });
  const review = { pullRequestId, headSha: 'MARKER-sha', attempts: 1, status: 'queued' as const };
  return prisma.review.create({ data: { ...review, ...data, trace: { create } } });
}
const lost = { category: 'interrupted' };
const blocked = { category: 'unroutable' };
const continued = (attempt = 2) => ({ attempt, outcome: 'succeeded' });
const saved = () => prisma.alert.findMany({ orderBy: { occurredAt: 'asc' } });
const get = (path: string, cookies = operator) => request(app.getHttpServer()).get(path).set('Cookie', cookies);
const post = (path: string, cookies = operator) =>
  request(app.getHttpServer()).post(path).set('Cookie', cookies).set('Origin', WEB_URL);

describe('NFR-SEC-006: alert about a blocked route', () => {
  it('names the step, its time, and the category, once per attempt', async () => {
    stubResend();
    const { id: reviewId } = await save([
      ['attempt', 9, blocked],
      ['candidates', 10, blocked],
      ['verification', 300, { category: 'inferenceUnavailable' }],
    ]);
    await loop.run(NOW);
    await loop.run(later(1));
    expect(await saved()).toMatchObject([
      { kind: 'blockedRoute', reviewId, attempt: 1, operation: 'candidates', category: 'unroutable', occurredAt: ago(10) },
    ]);
    expect(lines.map((line) => JSON.parse(line)).filter(({ alert }) => alert)).toMatchObject([
      { severity: 'error', operation: 'candidates', category: 'unroutable', alert: 'blockedRoute', reviewId },
    ]);
  });

  it('finds events from an outage of the API, but none older than a day', async () => {
    stubResend();
    await save([['candidates', 23 * 3600, blocked]]);
    await save([['candidates', 25 * 3600, blocked]]);
    await loop.run(NOW);
    expect(await saved()).toHaveLength(1);
  });
});

describe('NFR-REL-007: alert about a late recovery', () => {
  beforeEach(() => void stubResend());

  it.each<[string, Step[], object, number]>([
    ['still waits after 5 minutes', [['attempt', 301, lost]], {}, 1],
    ['still waits, but not that long', [['attempt', 300, lost]], {}, 0],
    ['continued too late', [['attempt', 400, lost], ['queue', 99, continued()]], { status: 'running', attempts: 2 }, 1],
    ['continued in time', [['attempt', 400, lost], ['queue', 100, continued()]], { status: 'running', attempts: 2 }, 0],
    ['was cancelled in time', [['attempt', 400, lost]], { status: 'cancelled', finishedAt: ago(100) }, 0],
    ['was cancelled too late', [['attempt', 400, lost]], { status: 'cancelled', finishedAt: ago(99) }, 1],
    ['failed in time', [['attempt', 400, lost]], { status: 'failed', finishedAt: ago(100) }, 0],
    ['failed for another reason and waits', [['attempt', 400, { category: 'githubUnavailable' }]], {}, 0],
    ['waits again after a later attempt', [['attempt', 900, lost]], { attempts: 2 }, 0],
  ])('decides about a review that %s', async (_, steps, review, count) => {
    await save(steps, review);
    await loop.run(NOW);
    expect(await saved()).toMatchObject(
      Array(count).fill({ kind: 'lateRecovery', attempt: 1, operation: 'attempt', category: 'interrupted', occurredAt: steps[0] && ago(steps[0][1]) }),
    );
  });

  it('notices a stopped worker whose review nobody took back, and tells once', async () => {
    const running = { status: 'running', attempts: 1 } as const;
    // A claim ends 60 seconds after the last sign of its worker.
    const review = await save([], { ...running, leaseExpiresAt: ago(301 - 60) });
    await save([], { ...running, leaseExpiresAt: ago(300 - 60) });
    await loop.run(NOW);
    expect(await saved()).toMatchObject([{ reviewId: review.id, kind: 'lateRecovery', occurredAt: ago(301) }]);
    await prisma.review.update({ where: { id: review.id }, data: { status: 'queued', leaseExpiresAt: null } });
    const step = { reviewId: review.id, attempt: 1, operation: 'attempt', outcome: 'failed', category: 'interrupted' } as const;
    await prisma.traceEvent.create({ data: { ...step, startedAt: ago(400), finishedAt: ago(301) } });
    await loop.run(NOW);
    expect(await saved()).toHaveLength(1);
  });
});

describe('NFR-OBS-004: email the operators', () => {
  it('sends one email that leads to the review and holds no content', async () => {
    const sent = stubResend();
    const { id } = await save([['candidates', 10, blocked]]);
    await loop.run(NOW);
    expect(sent).toHaveLength(1);
    const [{ email }] = sent as [Sent];
    expect(email).toMatchObject({ from: 'Slopslap <alerts@example.com>', to: ['one@example.com', 'two@example.com'] });
    expect(email.subject).toBe('Slopslap: No provider meets the privacy rules');
    for (const body of [email.text, email.html]) {
      expect(body).toContain('2027-01-03 11:59:50 UTC');
      expect(body).toContain('Find problems · attempt 1 · unroutable');
      expect(body).toContain(`${WEB_URL}/operations/reviews/${id}`);
    }
    expect(JSON.stringify(email) + lines.join('')).not.toContain('MARKER');
    expect(await saved()).toMatchObject([{ emailedAt: NOW }]);
  });

  it('collects the alerts of the next 15 minutes', async () => {
    const sent = stubResend();
    await save([['candidates', 10, blocked]]);
    await loop.run(NOW);
    await save([['candidates', 5, blocked]]);
    await save([['attempt', 400, lost]]);
    await loop.run(later(14));
    expect(sent).toHaveLength(1);
    await loop.run(later(15));
    await loop.run(later(31));
    expect(sent.map(({ email }) => email.subject)).toEqual([expect.any(String), 'Slopslap: 2 alerts']);
  });

  it('tries again after a failure, with the same key', async () => {
    let isDown = true;
    const refusal = { name: 'rate_limit_exceeded', statusCode: 429, message: 'one@example.com must wait' };
    const sent = stubResend(() => (isDown ? Response.json(refusal, { status: 429 }) : Response.json({ id: 'e1' })));
    await save([['candidates', 10, blocked]]);
    await loop.run(NOW);
    expect(await saved()).toMatchObject([{ emailedAt: null }]);
    expect(lines.join('')).toContain('"category":"rate_limit_exceeded"');
    expect(lines.join('')).not.toContain('one@example.com');
    isDown = false;
    await loop.run(later(1));
    expect(await saved()).toMatchObject([{ emailedAt: later(1) }]);
    expect(sent).toHaveLength(2);
    expect(sent[0]?.key).toMatch(/^[0-9a-f]{64}$/);
    expect(sent[1]?.key).toBe(sent[0]?.key);
  });

  it('sends one email if two API processes try at once', async () => {
    const sent = stubResend(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
      return Response.json({ id: 'e1' });
    });
    await save([['candidates', 10, blocked]]);
    await Promise.all([loop.run(NOW), loop.run(NOW), loop.run(NOW)]);
    expect(await saved()).toHaveLength(1);
    expect(sent).toHaveLength(1);
  });

  it('works without emails, and sends no old alerts once they are set up', async () => {
    const sent = stubResend();
    const quiet = await start({});
    await save([['candidates', 10, blocked]]);
    await quiet.get(AlertLoop).run(NOW);
    expect(await saved()).toMatchObject([{ emailedAt: null }]);
    const { body } = await request(quiet.getHttpServer()).get('/operations/alerts').set('Cookie', operator);
    expect(body).toMatchObject({ isEmailEnabled: false, alerts: [{ kind: 'blockedRoute' }] });
    await quiet.close();
    await app.get(AlertMailer).sendNew(later(24 * 60 + 1));
    expect(sent).toHaveLength(0);
  });

  it('lists at most 20 alerts in an email', () => {
    const alert = { kind: 'blockedRoute', reviewId: 'r', attempt: 1, operation: 'candidates', category: 'unroutable' } as const;
    const { text, html, subject } = writeAlertEmail(Array(23).fill({ ...alert, occurredAt: NOW }), WEB_URL);
    expect(subject).toBe('Slopslap: 23 alerts');
    expect(text.match(/Review r/g)).toHaveLength(20);
    for (const body of [text, html]) expect(body).toContain(`3 more on ${WEB_URL}/operations`);
  });
});

describe('FR-DASH-004: alerts are only for operators', () => {
  it('shows alerts without repository content', async () => {
    stubResend();
    await save([['candidates', 10, blocked]]);
    await loop.run(NOW);
    const { body, text } = await get('/operations/alerts').expect(200);
    expect(body).toMatchObject({ isEmailEnabled: true, alerts: [{ kind: 'blockedRoute', emailedAt: NOW.toISOString() }] });
    expect(text).not.toContain('MARKER');
  });

  it('lists the latest events first', async () => {
    stubResend();
    for (const seconds of [20, 10, 30]) await save([['candidates', seconds, blocked]]);
    await loop.run(NOW);
    const { body } = await get('/operations/alerts');
    expect(body.alerts.map((alert: { occurredAt: string }) => alert.occurredAt)).toEqual(
      [10, 20, 30].map((seconds) => ago(seconds).toISOString()),
    );
  });

  it('hides them from other users', async () => {
    const other = readCookies(await signIn(app, alice));
    const sent = stubResend();
    await get('/operations/alerts', other).expect(404);
    await get('/operations/availability', other).expect(404);
    await post('/operations/alerts/test', other).expect(404);
    expect(sent).toHaveLength(0);
  });

  it('sends a test email', async () => {
    const sent = stubResend();
    await post('/operations/alerts/test').expect(204);
    expect(sent).toMatchObject([{ email: { subject: 'Slopslap: alerts work', to: ['one@example.com', 'two@example.com'] } }]);
  });

  it('tells why Resend refused the test email, without its message', async () => {
    const refusal = { name: 'invalid_from_address', statusCode: 422, message: 'one@example.com' };
    stubResend(() => Response.json(refusal, { status: 422 }));
    const { body, text } = await post('/operations/alerts/test').expect(502);
    expect(body.reason).toBe('invalid_from_address');
    expect(text).not.toContain('one@');
  });
});

describe('NFR-REL-004: availability', () => {
  const observe = (minutesAgo: number, dashboard = true, reviews = true) =>
    prisma.availabilityCheck.create({ data: { minute: later(-minutesAgo), dashboard, reviews } });
  const measure = async () => (await get('/operations/availability').expect(200)).body;

  it('counts an outage of both once, and missing minutes apart', async () => {
    await Promise.all([observe(6), observe(5, false, false), observe(4, false), observe(3, true, false), observe(1)]);
    // The current minute has not ended.
    await observe(0, false);
    const counts = { available: 2, unavailable: 3, unobserved: 1, isOnTarget: false };
    expect(await measure()).toEqual({ since: later(-6).toISOString(), ...counts });
  });

  it('starts at the beginning of the month', async () => {
    await observe(3 * 24 * 60);
    await observe(1);
    const elapsed = 2 * 24 * 60 + 12 * 60;
    expect(await measure()).toMatchObject({ since: '2027-01-01T00:00:00.000Z', available: 1, unobserved: elapsed - 1, isOnTarget: null });
  });

  it('is unknown without any check', async () => {
    expect(await measure()).toEqual({ since: null, available: 0, unavailable: 0, unobserved: 0, isOnTarget: null });
  });

  it.each([
    [216, 0, true],
    [217, 0, false],
    [200, 16, true],
    [200, 17, null],
    [0, 43_200, null],
  ])('decides about %d unavailable and %d unobserved minutes of 30 days', (unavailable, unobserved, isOnTarget) => {
    expect(compare(unavailable, unobserved, 43_200)).toBe(isOnTarget);
  });
});
