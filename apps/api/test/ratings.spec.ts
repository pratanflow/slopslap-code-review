import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '@slopslap/backend';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';
import { type GitHubState, stubRepositoryAccess } from './fake-github.js';
import { alice, readCookies, signIn, WEB_URL } from './sign-in.js';

let app: INestApplication;
let prisma: PrismaService;
let github: GitHubState;
let cookies: string;
let repositoryId: string;
let reviewId: string;
let findingId: string;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  prisma = app.get(PrismaService);
});

beforeEach(async () => {
  await prisma.user.deleteMany();
  await prisma.repository.deleteMany();
  cookies = readCookies(await signIn(app, alice));
  ({ repositoryId, reviewId, findingId } = await saveFinding('1'));
  github = stubRepositoryAccess({ direct: true, effective: 'write', installed: [1, 2] });
});

afterEach(() => vi.unstubAllGlobals());
afterAll(() => app.close());

async function saveFinding(githubId: string, outcome = 'valid', status = 'completed') {
  const { id } = await prisma.repository.upsert({
    where: { githubId },
    update: {},
    create: { githubId, installationId: '555', owner: 'acme', name: `repo-${githubId}` },
  });
  const location = { path: 'a.ts', startLine: 1, endLine: 1 };
  const candidate = { location, category: 'logic', severity: 'high', claim: 'Fails.', trigger: 'Always.', consequence: 'Fails.', openQuestion: null };
  const bundle = { key: 'k', paths: [], gaps: [], unsupported: 0, promptVersion: 'x' };
  const number = await prisma.pullRequest.count();
  const review = await prisma.review.create({
    data: {
      headSha: 'a',
      status,
      filesTotal: 1,
      filesReviewed: 1,
      pullRequest: { create: { repositoryId: id, number: number + 1, scheduledSha: 'a' } },
      bundles: { create: { ...bundle, findings: { create: { position: 0, kind: 'defect', candidate, outcome } } } },
    } as any,
    include: { bundles: { include: { findings: true } } },
  });
  const [saved] = (review as any).bundles[0].findings;
  return { repositoryId: id, reviewId: review.id, findingId: saved.id as string };
}

const path = (finding = findingId, repository = repositoryId) => `/repositories/${repository}/findings/${finding}/rating`;
const put = (body: object, url = path(), origin = WEB_URL) =>
  request(app.getHttpServer()).put(url).set('Cookie', cookies).set('Origin', origin).send(body);
const withdraw = () => request(app.getHttpServer()).delete(path()).set('Cookie', cookies).set('Origin', WEB_URL);
const show = async () =>
  (await request(app.getHttpServer()).get(`/repositories/${repositoryId}/reviews/${reviewId}`).set('Cookie', cookies)).body.report
    .defects[0].feedback;

describe('FR-FEEDBACK-001: rate a finding', () => {
  it('saves a rating and shows it in the report', async () => {
    const response = await put({ verdict: 'incorrect', flags: ['wrongSeverity', 'wrongSeverity'], note: ' The caller checks. ' });

    const own = { verdict: 'incorrect', flags: ['wrongSeverity'], note: 'The caller checks.' };
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ correct: 0, incorrect: 1, unsure: 0, own });
    expect(await show()).toEqual(response.body);
  });

  it('keeps one rating per user, and leaves the ratings of others alone', async () => {
    await prisma.user.create({ data: { id: 'bob', name: 'bob', email: 'bob@example.com' } });
    await prisma.findingRating.create({ data: { findingId, userId: 'bob', verdict: 'incorrect', note: 'Private.' } });

    await put({ verdict: 'incorrect', note: 'Old.' });
    await put({ verdict: 'correct' });
    const feedback = await show();
    expect(feedback).toEqual({ correct: 1, incorrect: 1, unsure: 0, own: { verdict: 'correct', flags: [], note: null } });

    expect((await withdraw()).body).toEqual({ correct: 0, incorrect: 1, unsure: 0, own: null });
    // Repeating it changes nothing.
    expect((await withdraw()).status).toBe(200);
    expect(await prisma.findingRating.findMany()).toMatchObject([{ userId: 'bob' }]);
  });

  it('keeps one rating when two tabs send different ones at once', async () => {
    const responses = await Promise.all([put({ verdict: 'correct' }), put({ verdict: 'unsure' }), put({ verdict: 'incorrect' })]);

    expect(responses.map(({ status }) => status)).toEqual([200, 200, 200]);
    expect(await prisma.findingRating.count()).toBe(1);
  });

  it('accepts a flag without a verdict, which counts as no answer', async () => {
    expect((await put({ flags: ['duplicate'] })).body).toMatchObject({ correct: 0, incorrect: 0, unsure: 0, own: { verdict: null } });
  });

  it('changes neither the outcome of the finding nor the counts of the report', async () => {
    const before = await prisma.finding.findUniqueOrThrow({ where: { id: findingId } });
    await put({ verdict: 'incorrect' });

    expect(await prisma.finding.findUniqueOrThrow({ where: { id: findingId } })).toEqual(before);
  });

  it.each([
    [{}],
    [{ verdict: 'wrong' }],
    [{ verdict: 'toString' }],
    [{ note: 'Only a note.' }],
    [{ verdict: 'correct', flags: 'duplicate' }],
    [{ verdict: 'correct', flags: ['other'] }],
    [{ verdict: 'correct', note: 1 }],
    [{ verdict: 'correct', note: 'a\0b' }],
    [{ verdict: 'correct', note: 'a'.repeat(1001) }],
  ])('rejects %j', async (body) => {
    expect((await put(body)).status).toBe(400);
    expect(await prisma.findingRating.count()).toBe(0);
  });
});

describe('FR-FEEDBACK-001: protect ratings', () => {
  it('needs write access for every change', async () => {
    await put({ verdict: 'correct' });
    github.effective = 'read';

    expect([(await put({ verdict: 'incorrect' })).status, (await withdraw()).status]).toEqual([404, 404]);
    expect(await show()).toMatchObject({ correct: 1, own: { verdict: 'correct' } });
  });

  it('rejects a forged request from another site, and a visitor without a session', async () => {
    expect((await put({ verdict: 'correct' }, path(), 'https://evil.example')).status).toBe(403);
    cookies = '';
    expect((await put({ verdict: 'correct' })).status).toBe(401);
    expect(await prisma.findingRating.count()).toBe(0);
  });

  it('answers 404 for a finding of another repository or one that no report shows', async () => {
    const other = await saveFinding('2');
    const refuted = await saveFinding('1', 'invalid');
    const unfinished = await saveFinding('1', 'valid', 'running');

    for (const id of [other.findingId, refuted.findingId, unfinished.findingId, 'missing']) {
      expect((await put({ verdict: 'correct' }, path(id))).status).toBe(404);
    }
    expect(await prisma.findingRating.count()).toBe(0);
  });
});
