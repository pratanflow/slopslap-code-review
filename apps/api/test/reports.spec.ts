import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService, type ReviewStatus } from '@slopslap/backend';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';
import { stubRepositoryAccess } from './fake-github.js';
import { alice, readCookies, signIn, WEB_URL } from './sign-in.js';

let app: INestApplication;
let prisma: PrismaService;
let cookies: string;
let repositoryId: string;
let created: number;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  prisma = app.get(PrismaService);
});

beforeEach(async () => {
  created = 0;
  await prisma.user.deleteMany();
  await prisma.repository.deleteMany();
  cookies = readCookies(await signIn(app, alice));
  repositoryId = await connect('1');
});

afterEach(() => vi.unstubAllGlobals());
afterAll(() => app.close());

const connect = async (githubId: string) =>
  (await prisma.repository.create({ data: { githubId, installationId: '555', owner: 'acme', name: `repo-${githubId}` } })).id;

const get = (path = '', id = repositoryId, cookie = cookies) =>
  request(app.getHttpServer()).get(`/repositories/${id}/reviews${path}`).set('Cookie', cookie);

const evidence = [{ path: 'src/pay.ts', startLine: 5, endLine: 5, observation: 'Divides by count.' }];
const claim = (text: string, severity?: string) => ({
  location: { path: 'src/pay.ts', startLine: 5, endLine: 5 },
  category: 'edge-case',
  claim: text,
  consequence: 'Fails.',
  evidence: [],
  openQuestion: 'Can this happen?',
  ...(severity && { severity, trigger: 'count is 0.' }),
});

/** Save a review that is one minute newer than the last one. The last scheduled revision of pull request 7 is "b". */
async function saveReview(headSha: string, status: ReviewStatus, changes: object = {}, findings: object[] = [], repository = repositoryId) {
  const pullRequest = await prisma.pullRequest.upsert({
    where: { repositoryId_number: { repositoryId: repository, number: 7 } },
    update: {},
    create: { repositoryId: repository, number: 7, scheduledSha: 'b' },
  });
  const hasResult = status === 'completed' || status === 'partial';
  const createdAt = new Date(Date.UTC(2027, 0, 1, 10, created++));
  const bundle = { key: 'k', paths: ['src/pay.ts'], gaps: [], unsupported: 3, promptVersion: 'secret-prompt' };
  const { id } = await prisma.review.create({
    data: {
      headSha,
      status,
      createdAt,
      pullRequestId: pullRequest.id,
      ...(hasResult && { filesTotal: 2, filesReviewed: 2, gaps: [], finishedAt: new Date(createdAt.getTime() + 30_000) }),
      bundles: { create: { ...bundle, findings: { create: findings.map((finding, position) => ({ position, ...finding }) as any) } } },
      usage: {
        create: {
          generationId: `gen-${created}-${repository}`,
          attempt: 1,
          stage: 'candidates',
          requestedModel: 'secret-model',
          model: 'secret-model',
          cost: 0.123,
          durationMs: 1,
        },
      },
      ...changes,
    },
  });
  return id;
}

const findings = [
  { kind: 'defect', candidate: claim('Confirmed.', 'high'), outcome: 'valid', evidence },
  { kind: 'defect', candidate: claim('Refuted.', 'high'), outcome: 'invalid', evidence },
  { kind: 'defect', candidate: claim('Unchecked.', 'high'), failure: 'unusable' },
  { kind: 'defect', candidate: claim('Open.', 'low'), outcome: 'unresolved', evidence, question: 'Who calls this?' },
  { kind: 'advisory', candidate: claim('Advice.'), outcome: 'valid', evidence },
];

describe('FR-DASH-002: review history', () => {
  it('shows no reviews of a new repository', async () => {
    stubRepositoryAccess({ direct: true });
    const response = await get();

    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body).toEqual({
      repository: { owner: 'acme', name: 'repo-1', permission: 'read' },
      reviews: [],
      hasMore: false,
    });
  });

  it('lists the newest review first, with the same counts as the summary', async () => {
    stubRepositoryAccess({ direct: true });
    const old = await saveReview('a', 'completed');
    const current = await saveReview('b', 'completed', {}, findings);

    expect((await get()).body).toEqual({
      repository: expect.anything(),
      reviews: [
        {
          id: current,
          pullRequest: 7,
          headSha: 'b',
          status: 'completed',
          isPublishing: false,
          isCurrent: true,
          createdAt: '2027-01-01T10:01:00.000Z',
          finishedAt: '2027-01-01T10:01:30.000Z',
          counts: { defects: 1, advisories: 1, unresolved: 1, dismissed: 0 },
        },
        expect.objectContaining({ id: old, isCurrent: false, counts: { defects: 0, advisories: 0, unresolved: 0, dismissed: 0 } }),
      ],
      hasMore: false,
    });
  });

  it('gives no counts for a review without a report', async () => {
    stubRepositoryAccess({ direct: true });
    for (const status of ['queued', 'running', 'failed', 'cancelled'] as const) await saveReview('b', status);

    const { reviews } = (await get()).body;
    expect(reviews).toHaveLength(4);
    for (const review of reviews) expect(review).toMatchObject({ counts: null, isCurrent: false });
  });

  it('tells a result that waits for GitHub from a review that has not started', async () => {
    stubRepositoryAccess({ direct: true });
    await saveReview('b', 'queued', { analyzedAt: new Date(), outcome: 'completed', filesTotal: 1, filesReviewed: 1 });
    await saveReview('b', 'queued');

    expect((await get()).body.reviews).toMatchObject([
      { isPublishing: false, counts: null },
      { isPublishing: true, counts: null, isCurrent: false },
    ]);
  });

  it('continues after a page without gaps or repeats', async () => {
    stubRepositoryAccess({ direct: true });
    const ids = [];
    // Several have the same time.
    for (let i = 0; i < 60; i++) ids.push(await saveReview('b', 'cancelled', { createdAt: new Date(i % 3) }));
    const first = (await get()).body;
    const second = (await get(`?after=${first.reviews.at(-1).id}`)).body;

    expect([first.reviews.length, first.hasMore, second.reviews.length, second.hasMore]).toEqual([50, true, 10, false]);
    expect(new Set([...first.reviews, ...second.reviews].map(({ id }) => id))).toEqual(new Set(ids));
  });
});

describe('FR-DASH-002: which report is current', () => {
  const currentIds = async () =>
    (await get()).body.reviews.filter((review: any) => review.isCurrent).map((review: any) => review.id);

  it('has none while the newest revision has no report', async () => {
    stubRepositoryAccess({ direct: true });
    const old = await saveReview('a', 'completed');
    await saveReview('b', 'running');

    expect(await currentIds()).toEqual([]);
    expect((await get(`/${old}`)).body.isCurrent).toBe(false);
  });

  it('is the latest of several reports of the same revision, also if it failed', async () => {
    stubRepositoryAccess({ direct: true });
    await saveReview('b', 'completed');
    const latest = await saveReview('b', 'failed', { filesTotal: 1, filesReviewed: 0 });
    await saveReview('b', 'running');

    expect(await currentIds()).toEqual([latest]);
  });

  it('has none when the pull request needs no review, such as after it was closed', async () => {
    stubRepositoryAccess({ direct: true });
    await saveReview('b', 'completed');
    await prisma.pullRequest.updateMany({ data: { scheduledSha: null } });

    expect(await currentIds()).toEqual([]);
  });
});

describe('FR-DASH-002: one report', () => {
  it('shows the selected revision with its coverage, findings, and evidence', async () => {
    stubRepositoryAccess({ direct: true });
    const gaps = [{ reason: 'diff-too-large', path: 'src/big.ts' }];
    const id = await saveReview('a', 'partial', { gaps, filesReviewed: 1 }, findings);
    await saveReview('b', 'completed');
    const { status, body } = await get(`/${id}`);

    expect(status).toBe(200);
    expect(body).toMatchObject({
      repository: { owner: 'acme', name: 'repo-1', permission: 'read' },
      id,
      headSha: 'a',
      status: 'partial',
      isCurrent: false,
    });
    const feedback = { correct: 0, incorrect: 0, unsure: 0, own: null };
    const shared = { feedback, dismissal: null, recording: null, id: expect.any(String), location: { path: 'src/pay.ts', startLine: 5, endLine: 5 }, category: 'edge-case', consequence: 'Fails.', evidence };
    expect(body.report).toEqual({
      filesTotal: 2,
      filesReviewed: 1,
      gaps: [{ path: 'src/big.ts', text: expect.stringContaining('too large'), specifier: null, isReviewed: false }],
      defects: [{ ...shared, kind: 'defect', severity: 'high', claim: 'Confirmed.', trigger: 'count is 0.', question: null }],
      advisories: [{ ...shared, kind: 'advisory', severity: null, claim: 'Advice.', trigger: null, question: null }],
      unresolved: [{ ...shared, kind: 'defect', severity: 'low', claim: 'Open.', trigger: 'count is 0.', question: 'Who calls this?' }],
      dismissed: [],
      recording: null,
    });
  });

  it('falls back to the question that came with an unresolved claim', async () => {
    stubRepositoryAccess({ direct: true });
    const id = await saveReview('b', 'completed', {}, [{ kind: 'advisory', candidate: claim('Open.'), outcome: 'unresolved' }]);
    expect((await get(`/${id}`)).body.report.unresolved).toMatchObject([{ question: 'Can this happen?' }]);
  });

  it.each(['queued', 'running', 'failed', 'cancelled'] as const)('has no report for a %s review', async (status) => {
    stubRepositoryAccess({ direct: true });
    const id = await saveReview('b', status, {}, findings);
    expect((await get(`/${id}`)).body).toMatchObject({ status, report: null });
  });

  it('FR-DASH-004: reveals no costs, models, or prompts, even to an administrator', async () => {
    stubRepositoryAccess({ direct: true, effective: 'admin' });
    const id = await saveReview('b', 'completed', {}, findings);

    for (const { text } of [await get(), await get(`/${id}`)]) {
      expect(text).not.toMatch(/secret|0\.123|cost|model|prompt|Refuted|Unchecked/i);
    }
  });
});

describe('FR-AUTH-002: protect reports', () => {
  it.each([
    ['only sees a public repository', { effective: 'read' as const }],
    ['lost access', { effective: 'none' as const }],
  ])('answers 404 to a user who %s, also for a saved link', async (_, access) => {
    const state = stubRepositoryAccess({ direct: true });
    const id = await saveReview('b', 'completed');
    expect((await get(`/${id}`)).status).toBe(200);

    Object.assign(state, { direct: false, ...access });
    expect([(await get()).status, (await get(`/${id}`)).status]).toEqual([404, 404]);
  });

  it('answers 401 to a visitor who is not signed in', async () => {
    stubRepositoryAccess({ direct: true });
    const id = await saveReview('b', 'completed');
    expect([(await get('', repositoryId, '')).status, (await get(`/${id}`, repositoryId, '')).status]).toEqual([401, 401]);
  });

  it('answers 503 without data if GitHub cannot confirm the access', async () => {
    const id = await saveReview('b', 'completed');
    stubRepositoryAccess({ direct: true, outage: 502 });
    expect((await get(`/${id}`)).status).toBe(503);
  });

  it('does not show a review through another repository', async () => {
    stubRepositoryAccess({ direct: true, installed: [1, 2], withoutGrant: [2] });
    const other = await connect('2');
    const id = await saveReview('b', 'completed', {}, findings, other);

    expect((await get(`/${id}`)).status).toBe(404);
    expect((await get(`?after=${id}`)).status).toBe(400);
    expect((await get()).body.reviews).toEqual([]);
    expect((await get('', other)).status).toBe(404);
  });

  it.each(['?after=unknown', '?after=', '?after=a&after=b'])('rejects %s', async (query) => {
    stubRepositoryAccess({ direct: true });
    expect((await get(query)).status).toBe(400);
  });

  it('hides the reports of a disconnected repository', async () => {
    stubRepositoryAccess({ direct: true });
    const id = await saveReview('b', 'completed');
    await prisma.repository.updateMany({ data: { disconnectedAt: new Date() } });
    expect((await get(`/${id}`)).status).toBe(404);
  });
});

describe('FR-VERIFY-003: recording of a defect', () => {
  const image = Buffer.from('picture');
  const video = Buffer.from('0123456789');
  const recording = {
    isReproduced: true,
    checks: [{ label: 'Pays once', expected: '1', actual: '2', isMet: false }],
    script: 'await check()',
    stubs: [],
  };
  const getFile = (id: string, file: string, repository = repositoryId, headers = {}) =>
    request(app.getHttpServer())
      .get(`/repositories/${repository}/findings/${id}/recording/${file}`)
      .set({ Cookie: cookies, ...headers });

  async function saveRecording(repository = repositoryId) {
    const data = { ...recording, image, video };
    const finding = { kind: 'defect', candidate: claim('Recorded.', 'high'), outcome: 'valid', evidence, recording: { create: data } };
    const reviewId = await saveReview('b', 'completed', {}, [finding], repository);
    return { reviewId, id: (await prisma.finding.findFirstOrThrow({ where: { bundle: { reviewId } } })).id };
  }

  it('describes it in the report, and sends its files', async () => {
    stubRepositoryAccess({ direct: true });
    const { reviewId, id } = await saveRecording();
    expect((await get(`/${reviewId}`)).body.report.defects[0].recording).toEqual(recording);

    const response = await getFile(id, 'image.png');
    expect(response.body).toEqual(image);
    expect(response.headers).toMatchObject({
      'content-type': 'image/png',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox",
    });
    expect((await getFile(id, 'video.webm')).body).toEqual(video);
    expect((await getFile(id, 'other')).status).toBe(404);
  });

  it('sends a part of the video, so that people can jump in it', async () => {
    stubRepositoryAccess({ direct: true });
    const { id } = await saveRecording();
    const part = await getFile(id, 'video.webm', repositoryId, { Range: 'bytes=2-4' });
    expect([part.status, part.headers['content-range'], part.body.toString()]).toEqual([206, 'bytes 2-4/10', '234']);
    expect((await getFile(id, 'video.webm', repositoryId, { Range: 'bytes=50-' })).status).toBe(416);
  });

  it('NFR-SEC-002: hides it from other repositories and people without access', async () => {
    stubRepositoryAccess({ direct: true });
    const { id } = await saveRecording(await connect('2'));
    expect((await getFile(id, 'video.webm')).status).toBe(404);

    const own = await saveRecording();
    expect((await getFile(own.id, 'video.webm', repositoryId, { Cookie: '' })).status).toBe(401);
    stubRepositoryAccess({});
    expect((await getFile(own.id, 'video.webm')).status).toBe(404);
  });
});

describe('FR-VERIFY-004: video of what a pull request does', () => {
  const checks = [{ label: 'Lowers the total', expected: '45', actual: '45', isMet: true, startMs: 1200 }];
  const finished = { title: 'A coupon.', checks, notShown: ['mobile app'], script: 'await check()', stubs: [] };
  const url = (id: string, repository = repositoryId) => `/repositories/${repository}/reviews/${id}/recording`;
  const press = (id: string, repository = repositoryId, origin = WEB_URL) =>
    request(app.getHttpServer()).post(url(id, repository)).set({ Cookie: cookies, Origin: origin });
  const save = (reviewId: string, more: object) =>
    prisma.changeRecording.update({
      where: { reviewId },
      data: { startedAt: new Date(), finishedAt: new Date(), ...more } as never,
    });

  it('waits for a worker, and keeps a video in which everything is as expected', async () => {
    stubRepositoryAccess({ direct: true, effective: 'write' });
    const id = await saveReview('b', 'completed');
    const first = await press(id);
    expect([first.status, first.body]).toEqual([202, { recording: { status: 'waiting' } }]);
    await prisma.changeRecording.update({ where: { reviewId: id }, data: { startedAt: new Date() } });
    expect((await press(id)).body).toEqual({ recording: { status: 'running' } });

    await save(id, { ...finished, basis: 'secret-basis', image: Buffer.from('picture'), video: Buffer.from('0123456789') });
    const shown = { status: 'finished', finishedAt: expect.any(String), ...finished, isReused: false };
    expect((await press(id)).body).toEqual({ recording: shown });
    expect((await get(`/${id}`)).body.report.recording).toEqual(shown);

    const video = await request(app.getHttpServer()).get(`${url(id)}/video.webm`).set({ Cookie: cookies, Range: 'bytes=2-4' });
    expect([video.status, video.body.toString()]).toEqual([206, '234']);
    const image = await request(app.getHttpServer()).get(`${url(id)}/image.png`).set('Cookie', cookies);
    expect(image.body.toString()).toBe('picture');
  });

  it('makes a new video after a failure, or if something was not as expected', async () => {
    stubRepositoryAccess({ direct: true, effective: 'write' });
    const id = await saveReview('b', 'completed');
    await press(id);
    await save(id, { failure: 'impossible', reason: 'Only a build.' });
    expect((await get(`/${id}`)).body.report.recording).toEqual({ status: 'failed', failure: 'impossible', reason: 'Only a build.' });
    expect((await press(id)).body).toEqual({ recording: { status: 'waiting' } });

    await save(id, { ...finished, checks: [{ ...checks[0], isMet: false }], video: Buffer.from('old') });
    // Two people press at once.
    await Promise.all([press(id), press(id)]);
    expect(await prisma.changeRecording.findMany()).toMatchObject([{ startedAt: null, finishedAt: null, video: null }]);
  });

  it('NFR-SEC-002: is only for people with write access to this repository', async () => {
    stubRepositoryAccess({ direct: true, effective: 'read' });
    const id = await saveReview('b', 'completed');
    expect((await press(id)).status).toBe(404);

    stubRepositoryAccess({ direct: true, effective: 'write' });
    const running = await saveReview('c', 'running');
    const foreign = await saveReview('d', 'completed', {}, [], await connect('2'));
    for (const other of [running, foreign, 'missing']) expect((await press(other)).status).toBe(404);
    expect((await press(id, repositoryId, 'http://evil.test')).status).toBe(403);
    expect(await prisma.changeRecording.count()).toBe(0);

    await prisma.changeRecording.create({ data: { reviewId: foreign, video: Buffer.from('x') } });
    expect((await request(app.getHttpServer()).get(`${url(foreign)}/video.webm`).set('Cookie', cookies)).status).toBe(404);
  });
});
