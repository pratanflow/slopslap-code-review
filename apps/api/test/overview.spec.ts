import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '@slopslap/backend';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';
import { stubRepositoryAccess } from './fake-github.js';
import { alice, readCookies, signIn } from './sign-in.js';

let app: INestApplication;
let prisma: PrismaService;
let cookies: string;
let a: string;
let b: string;
let count = 0;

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
  a = await connect('1');
  b = await connect('2');
});

afterEach(() => vi.unstubAllGlobals());
afterAll(() => app.close());

const connect = async (githubId: string) =>
  (await prisma.repository.create({ data: { githubId, installationId: '555', owner: 'acme', name: `repo-${githubId}` } })).id;

const get = (path = '/overview', cookie = cookies) => request(app.getHttpServer()).get(path).set('Cookie', cookie);

const defect = (severity: string, outcome = 'valid') => ({ kind: 'defect', outcome, candidate: { severity } });

interface Saved {
  number?: number;
  headSha?: string;
  status?: string;
  seconds?: number;
  findings?: object[];
  usage?: { inputTokens: number | null; outputTokens: number | null }[];
  recoversId?: string;
}

/** Save a review that ended. The newest revision of every pull request is "new". */
async function save(repositoryId: string, saved: Saved = {}): Promise<string> {
  const { number = 7, headSha = 'new', status = 'completed', seconds = 60, findings = [], usage = [], recoversId } = saved;
  const pullRequest = await prisma.pullRequest.upsert({
    where: { repositoryId_number: { repositoryId, number } },
    update: {},
    create: { repositoryId, number, scheduledSha: 'new' },
  });
  const createdAt = new Date(Date.UTC(2027, 0, 1, 10, count++));
  const bundle = { key: 'k', paths: [], gaps: [], unsupported: 0, promptVersion: 'x' };
  const inference = { attempt: 1, stage: 'candidates', requestedModel: 'secret-model', model: 'secret-model', cost: 0.5, durationMs: 1 };
  const data = {
    pullRequestId: pullRequest.id,
    headSha,
    status,
    createdAt,
    finishedAt: new Date(createdAt.getTime() + seconds * 1000),
    filesTotal: 1,
    recoversId,
    bundles: { create: { ...bundle, findings: { create: findings.map((finding, position) => ({ position, ...finding })) } } },
    usage: { create: usage.map((tokens) => ({ generationId: `overview-${count++}`, ...inference, ...tokens })) },
  };
  return (await prisma.review.create({ data: data as any })).id;
}

const none = { critical: 0, high: 0, medium: 0, low: 0 };

describe('FR-DASH-001: overview', () => {
  it('shows rates without data as unavailable, not as zero', async () => {
    stubRepositoryAccess({ direct: true, installed: [1, 2] });
    const response = await get();

    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body).toEqual({
      repositories: [
        { id: a, owner: 'acme', name: 'repo-1', permission: 'read', activeDefects: none, latestReview: null },
        { id: b, owner: 'acme', name: 'repo-2', permission: 'read', activeDefects: none, latestReview: null },
      ],
      recentReviews: [],
      reviews: { completed: 0, partial: 0, failed: 0, cancelled: 0 },
      completionRate: null,
      averageDurationMs: null,
      activeDefects: { critical: 0, high: 0, medium: 0, low: 0 },
      acceptanceRate: null,
      feedback: { published: 0, rated: 0, accepted: 0, rejected: 0, disputed: 0, correct: 0, incorrect: 0, unsure: 0 },
      tokenUsage: [],
      incomplete: false,
    });
  });

  it('gives the same empty answer to a user without repositories', async () => {
    await save(a, { findings: [defect('high')] });
    stubRepositoryAccess({ installed: [1, 2] });

    expect((await get()).body).toMatchObject({ repositories: [], reviews: { completed: 0 }, completionRate: null, tokenUsage: [] });
  });

  it('counts outcomes, and leaves cancelled reviews and recoveries out of the completion rate', async () => {
    stubRepositoryAccess({ direct: true, installed: [1, 2] });
    await save(a, { seconds: 60 });
    await save(b, { seconds: 120 });
    const partial = await save(a, { status: 'partial', seconds: 900 });
    await save(a, { status: 'failed', number: 8, seconds: 900 });
    await save(a, { status: 'cancelled', number: 9 });
    await save(a, { recoversId: partial, seconds: 30 });

    expect((await get()).body).toMatchObject({
      reviews: { completed: 3, partial: 1, failed: 1, cancelled: 1 },
      completionRate: 0.5,
      averageDurationMs: 70_000,
    });
  });

  it('counts only confirmed defects of current reports as active', async () => {
    stubRepositoryAccess({ direct: true, installed: [1, 2] });
    await save(a, { headSha: 'old', findings: [defect('critical')] });
    await save(a, { findings: [defect('high'), defect('low'), defect('high', 'invalid'), defect('high', 'unresolved')] });
    await save(b, { findings: [defect('high')] });
    await save(b, { number: 8, findings: [defect('critical')] });
    await prisma.pullRequest.updateMany({ where: { number: 8 }, data: { scheduledSha: null } });

    expect((await get()).body.activeDefects).toEqual({ critical: 0, high: 2, medium: 0, low: 1 });
  });

  it('says for each repository what is open, and how its newest review went', async () => {
    stubRepositoryAccess({ direct: true, installed: [1, 2] });
    await save(a, { headSha: 'old', findings: [defect('critical')] });
    const newest = await save(a, { findings: [defect('high'), defect('low')] });
    const failed = await save(b, { status: 'cancelled' });

    const { repositories } = (await get()).body;
    expect(repositories).toMatchObject([
      { id: a, activeDefects: { ...none, high: 1, low: 1 }, latestReview: { id: newest, isCurrent: true, counts: { defects: 2 } } },
      // No report, which is not the same as a clean one.
      { id: b, activeDefects: none, latestReview: { id: failed, status: 'cancelled', counts: null } },
    ]);
  });

  it('lists the newest reviews of all repositories together', async () => {
    stubRepositoryAccess({ direct: true, installed: [1, 2] });
    const saved: string[] = [];
    for (let index = 0; index < 10; index++) saved.push(await save(index % 2 ? a : b, { number: index + 1 }));

    const { recentReviews } = (await get()).body;
    expect(recentReviews.map(({ id }: { id: string }) => id)).toEqual(saved.toReversed().slice(0, 6));
    expect(recentReviews[0]).toMatchObject({ repositoryId: a, pullRequest: 10, status: 'completed' });
  });

  it('takes nothing from a repository that the user cannot see', async () => {
    await save(a, { seconds: 60 });
    await save(b, { status: 'failed' });
    await save(b, { number: 8, seconds: 600, findings: [defect('critical')], usage: [{ inputTokens: 5, outputTokens: 5 }] });
    stubRepositoryAccess({ direct: true, effective: 'admin', installed: [1, 2], withoutGrant: [2] });
    const response = await get();

    expect(response.body).toMatchObject({
      reviews: { completed: 1, failed: 0 },
      completionRate: 1,
      averageDurationMs: 60_000,
      activeDefects: { critical: 0 },
    });
    expect(response.body.tokenUsage).toHaveLength(1);
    expect(response.body.recentReviews).toHaveLength(1);
    expect(response.text).not.toMatch(new RegExp(`repo-2|${b}`));
  });

  describe('FR-EVAL-002: feedback', () => {
    const user = (id: string) => prisma.user.create({ data: { id, name: id, email: `${id}@example.com` } });
    const findingsOf = (reviewId: string) =>
      prisma.finding.findMany({ where: { bundle: { reviewId } }, orderBy: { position: 'asc' } });
    const rate = (findingId: string, userId: string, verdict: string | null) =>
      prisma.findingRating.create({ data: { findingId, userId, verdict, flags: verdict ? [] : ['unnecessary'] } as any });

    beforeEach(async () => {
      await Promise.all(['u1', 'u2'].map(user));
      stubRepositoryAccess({ direct: true, installed: [1, 2], withoutGrant: [2] });
    });

    it('measures the acceptance only of findings that were clearly assessed', async () => {
      const review = await save(a, { findings: Array.from({ length: 4 }, () => defect('high')) });
      const [first, second, third] = await findingsOf(review);
      await rate(first!.id, 'u1', 'correct');
      await rate(first!.id, 'u2', 'correct');
      await rate(second!.id, 'u1', 'incorrect');
      await rate(third!.id, 'u1', 'unsure');

      expect((await get()).body).toMatchObject({
        acceptanceRate: 0.5,
        feedback: { published: 4, rated: 3, accepted: 1, rejected: 1, disputed: 0, correct: 2, incorrect: 1, unsure: 1 },
      });
    });

    it('counts a disputed finding once, on neither side', async () => {
      const [finding] = await findingsOf(await save(a, { findings: [defect('high')] }));
      await rate(finding!.id, 'u1', 'correct');
      await rate(finding!.id, 'u2', 'incorrect');

      expect((await get()).body).toMatchObject({
        acceptanceRate: null,
        feedback: { published: 1, rated: 1, accepted: 0, rejected: 0, disputed: 1 },
      });
    });

    it('does not take a flag for a verdict', async () => {
      const [finding] = await findingsOf(await save(a, { findings: [defect('high')] }));
      await rate(finding!.id, 'u1', null);

      expect((await get()).body).toMatchObject({ acceptanceRate: null, feedback: { published: 1, rated: 0 } });
    });

    it('leaves out hidden findings, other repositories, and the original of a recovery', async () => {
      const original = await save(a, { status: 'partial', findings: [defect('high')] });
      const recovery = await save(a, { recoversId: original, findings: [defect('high'), defect('high', 'invalid')] });
      const other = await save(b, { findings: [defect('high')] });
      for (const review of [original, recovery, other]) await rate((await findingsOf(review))[0]!.id, 'u1', 'correct');

      expect((await get()).body.feedback).toMatchObject({ published: 1, rated: 1, accepted: 1 });
    });
  });

  it('says when GitHub could not confirm the access to a repository', async () => {
    await save(b);
    stubRepositoryAccess({ direct: true, installed: [1, 2], failing: [2] });

    expect((await get()).body).toMatchObject({ incomplete: true, reviews: { completed: 0 } });
  });

  it('shows token usage per repository, only while the user is an administrator', async () => {
    const state = stubRepositoryAccess({ direct: true, effective: 'admin', installed: [1, 2] });
    await save(a, { status: 'failed', usage: [{ inputTokens: 100, outputTokens: 10 }] });
    await save(a, { usage: [{ inputTokens: 300, outputTokens: 20 }] });
    await save(b, { usage: [{ inputTokens: 7, outputTokens: null }] });

    const response = await get();
    expect(response.body.tokenUsage).toEqual([
      { repository: { id: a, owner: 'acme', name: 'repo-1' }, inputTokens: 400, outputTokens: 30, isIncomplete: false },
      { repository: { id: b, owner: 'acme', name: 'repo-2' }, inputTokens: 7, outputTokens: 0, isIncomplete: true },
    ]);
    // FR-DASH-004
    expect(response.text).not.toMatch(/secret-model|cost/);

    state.effective = 'write';
    expect((await get()).body).toMatchObject({ tokenUsage: [], reviews: { completed: 2 } });
  });

  it('answers 401 to a visitor who is not signed in', async () => {
    expect((await get('/overview', '')).status).toBe(401);
  });
});

describe('FR-DASH-003: repository settings', () => {
  const settings = () => get(`/repositories/${a}/settings`);

  it('shows an administrator whether the connection works', async () => {
    const state = stubRepositoryAccess({ direct: true, effective: 'admin' });
    const response = await settings();
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body).toEqual({ id: a, owner: 'acme', name: 'repo-1', missingPermissions: [] });

    state.appPermissions = { ...state.appPermissions, pull_requests: 'read' };
    expect((await settings()).body.missingPermissions).toEqual(['pull_requests (write)']);
  });

  it('shows nothing without administrative access, also after it was lost', async () => {
    const state = stubRepositoryAccess({ direct: true, effective: 'admin' });
    expect((await settings()).status).toBe(200);

    state.effective = 'write';
    const response = await settings();
    expect(response.status).toBe(404);
    expect(response.text).not.toContain('repo-1');
  });

  it('shows nothing of a disconnected repository', async () => {
    stubRepositoryAccess({ direct: true, effective: 'admin' });
    await prisma.repository.update({ where: { id: a }, data: { disconnectedAt: new Date() } });

    expect((await settings()).status).toBe(404);
  });
});
