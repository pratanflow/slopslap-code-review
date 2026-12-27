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

const path = (finding = findingId) => `/repositories/${repositoryId}/findings/${finding}/dismissal`;
const dismiss = (body: object = {}, url = path(), origin = WEB_URL) =>
  request(app.getHttpServer()).put(url).set('Cookie', cookies).set('Origin', origin).send(body);
const restore = (url = path()) => request(app.getHttpServer()).delete(url).set('Cookie', cookies).set('Origin', WEB_URL);
const get = async (url: string) => (await request(app.getHttpServer()).get(url).set('Cookie', cookies)).body;
const show = async () => (await get(`/repositories/${repositoryId}/reviews/${reviewId}`)).report;
const summaryDueAt = async () => (await prisma.pullRequest.findFirstOrThrow({ where: { repositoryId } })).summaryDueAt;

describe('FR-FEEDBACK-002: dismiss intended behavior', () => {
  it('moves the finding out of every active count, and keeps its result', async () => {
    const before = await prisma.finding.findUniqueOrThrow({ where: { id: findingId } });
    const response = await dismiss({ note: ' The caller checks. ' });

    const dismissal = { by: alice.login, at: expect.any(String), note: 'The caller checks.', isCarried: false };
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ dismissal });
    expect(await show()).toMatchObject({ defects: [], dismissed: [{ id: findingId, severity: 'high', dismissal }] });
    const { reviews } = await get(`/repositories/${repositoryId}/reviews`);
    expect(reviews[0].counts).toEqual({ defects: 0, advisories: 0, unresolved: 0, dismissed: 1 });
    expect((await get('/overview')).activeDefects.high).toBe(0);
    expect(await prisma.finding.findUniqueOrThrow({ where: { id: findingId } })).toEqual(before);
  });

  it('makes the finding active again after a reversal, also by another user', async () => {
    await prisma.user.create({ data: { id: 'bob', name: 'bob', email: 'bob@example.com' } });
    await prisma.findingDismissal.create({ data: { findingId, originId: findingId, userId: 'bob' } });
    // It keeps the first dismissal.
    expect((await dismiss({ note: 'Mine.' })).body.dismissal).toMatchObject({ by: 'bob', note: null });

    expect((await restore()).body).toEqual({ dismissal: null });
    expect((await restore()).status).toBe(200);
    expect(await show()).toMatchObject({ defects: [{ id: findingId, dismissal: null }], dismissed: [] });
    expect((await get('/overview')).activeDefects.high).toBe(1);
  });

  it('is reversed in every review that shares the dismissal, and in no other', async () => {
    const [later, other] = [await saveFinding('1'), await saveFinding('1')];
    await dismiss({ note: 'Intended.' });
    await dismiss({}, path(other.findingId));
    await prisma.findingDismissal.create({ data: { findingId: later.findingId, originId: findingId } });
    const { body } = await request(app.getHttpServer())
      .get(`/repositories/${repositoryId}/reviews/${later.reviewId}`)
      .set('Cookie', cookies);
    expect(body.report.dismissed).toMatchObject([{ dismissal: { isCarried: true } }]);

    await restore(path(later.findingId));
    expect(await prisma.findingDismissal.findMany()).toMatchObject([{ findingId: other.findingId }]);
  });

  it('also reverses a copy that a review adds at the same moment', async () => {
    const later = await saveFinding('1');
    await dismiss();
    let restored: Promise<unknown> | undefined;
    await prisma.$transaction(async (tx) => {
      // The worker locks the dismissal like this before it copies it.
      await tx.findingDismissal.update({ where: { findingId }, data: { findingId } });
      restored = restore().then(({ status }) => expect(status).toBe(200));
      await new Promise((resolve) => setTimeout(resolve, 500));
      await tx.findingDismissal.create({ data: { findingId: later.findingId, originId: findingId } });
    });
    await restored;

    expect(await prisma.findingDismissal.count()).toBe(0);
  });

  it('has the summary on GitHub corrected, but only after a change and if there is one', async () => {
    await dismiss();
    expect(await summaryDueAt()).toBeNull();

    const other = await saveFinding('2');
    await prisma.pullRequest.updateMany({ data: { summaryCommentId: '1' } });
    await dismiss();
    expect(await summaryDueAt()).toBeNull();
    await restore();
    expect(await summaryDueAt()).toEqual(expect.any(Date));
    const { bundle } = await prisma.finding.findUniqueOrThrow({
      where: { id: other.findingId },
      select: { bundle: { select: { review: { select: { pullRequest: true } } } } },
    });
    expect(bundle.review.pullRequest.summaryDueAt).toBeNull();
  });

  it('neither dismisses because of a rating, nor rates because of a dismissal', async () => {
    await dismiss();
    expect((await show()).dismissed[0].feedback).toEqual({ correct: 0, incorrect: 0, unsure: 0, own: null });
  });

  it('rejects a note that is too long', async () => {
    expect((await dismiss({ note: 'a'.repeat(1001) })).status).toBe(400);
    expect(await prisma.findingDismissal.count()).toBe(0);
  });
});

describe('FR-FEEDBACK-002: protect dismissals', () => {
  it('needs write access for every change', async () => {
    github.effective = 'read';
    expect((await dismiss()).status).toBe(404);
    expect(await prisma.findingDismissal.count()).toBe(0);

    await prisma.findingDismissal.create({ data: { findingId, originId: findingId } });
    expect((await restore()).status).toBe(404);
    expect((await show()).dismissed).toHaveLength(1);
  });

  it('NFR-SEC-001: rejects a forged request from another site, and a visitor without a session', async () => {
    expect((await dismiss({}, path(), 'https://evil.example')).status).toBe(403);
    cookies = '';
    expect((await dismiss()).status).toBe(401);
    expect(await prisma.findingDismissal.count()).toBe(0);
  });

  it('answers 404 for a finding of another repository or one that no report shows', async () => {
    const other = await saveFinding('2');
    const refuted = await saveFinding('1', 'invalid');
    for (const { findingId: id } of [other, refuted]) {
      expect([(await dismiss({}, path(id))).status, (await restore(path(id))).status]).toEqual([404, 404]);
    }
    expect(await prisma.findingDismissal.count()).toBe(0);
  });
});
