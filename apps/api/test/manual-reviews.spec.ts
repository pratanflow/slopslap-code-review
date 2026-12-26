import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '@slopslap/backend';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';
import { DueReviews } from '../src/reviews/due-reviews.js';
import { type GitHubState, stubRepositoryAccess } from './fake-github.js';
import { alice, readCookies, signIn, WEB_URL } from './sign-in.js';

let app: INestApplication;
let prisma: PrismaService;
let cookies: string;
let repositoryId: string;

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
  ({ id: repositoryId } = await prisma.repository.create({
    data: { githubId: '1', installationId: '555', owner: 'acme', name: 'repo-1' },
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await app.close();
});

/** Alice can write, and pull request 7 is open at revision "a". */
const stub = (overrides: Partial<GitHubState> = {}) =>
  stubRepositoryAccess({
    direct: true,
    effective: 'write',
    pullRequests: { '1/7': { head: 'a' } },
    ...overrides,
  });

const requestReview = (number: number | string = 7) =>
  request(app.getHttpServer())
    .post(`/repositories/${repositoryId}/pull-requests/${number}/reviews`)
    .set('Cookie', cookies)
    .set('Origin', WEB_URL);

const START = Date.UTC(2027, 0, 1, 10);
const second = (count: number) => new Date(START + count * 1000);
const requestDue = (count: number) => app.get(DueReviews).request(second(count));

/** A push of revision "a" is waiting for its review at this second. */
const schedulePush = (dueAt: number) =>
  prisma.pullRequest.create({
    data: { repositoryId, number: 7, scheduledSha: 'a', reviewDueAt: second(dueAt) },
  });

describe('FR-PR-004: request a manual review', () => {
  it('accepts a review of the current revision at once', async () => {
    stub();
    const response = await requestReview();

    expect(response.status).toBe(202);
    expect(response.body).toEqual({ id: expect.any(String), headSha: 'a', status: 'queued', isNew: true, isRecovery: false });
    expect(await prisma.review.findMany({ include: { outboxEntry: true } })).toMatchObject([
      { id: response.body.id, outboxEntry: { dispatchedAt: null } },
    ]);
  });

  it('replaces the timer of a push, so only one review starts', async () => {
    stub();
    await schedulePush(115);
    await requestReview();
    await requestDue(115);

    expect(await prisma.review.count()).toBe(1);
  });

  it('accepts one review when the timer ends during the request', async () => {
    stub();
    await schedulePush(115);
    const [response] = await Promise.all([requestReview(), requestDue(115)]);

    expect(response.status).toBe(202);
    expect(await prisma.review.count()).toBe(1);
  });

  it('returns the active review when the request is repeated or sent many times at once', async () => {
    stub();
    const responses = [...(await Promise.all(Array.from({ length: 8 }, () => requestReview()))), await requestReview()];

    expect(new Set(responses.map(({ status }) => status))).toEqual(new Set([202]));
    expect(new Set(responses.map(({ body }) => body.id)).size).toBe(1);
    expect(responses.filter(({ body }) => body.isNew)).toHaveLength(1);
  });

  it.each(['completed', 'partial', 'failed', 'cancelled'] as const)(
    'starts a new review of the same revision after a %s one',
    async (status) => {
      stub();
      const first = await requestReview();
      await prisma.review.updateMany({ data: { status } });
      const next = await requestReview();

      expect(next.body).toMatchObject({ headSha: 'a', isNew: true });
      expect(next.body.id).not.toBe(first.body.id);
    },
  );

  describe('NFR-REL-002: retry only the failed scope', () => {
    const failed = { reason: 'review-failed', path: 'a.ts', cause: 'temporary' };

    it.each([
      ['partial', [{ reason: 'file-limit' }, failed]],
      ['failed', [failed]],
      ['failed', undefined],
    ] as const)('continues a %s review with the gaps %j', async (status, gaps) => {
      stub();
      const first = await requestReview();
      await prisma.review.updateMany({ data: { status, gaps: gaps && [...gaps] } });
      const next = await requestReview();
      const repeated = await requestReview();

      expect(next.body).toMatchObject({ headSha: 'a', isNew: true, isRecovery: true });
      expect(repeated.body).toEqual({ ...next.body, isNew: false });
      // The first result stays in the history.
      expect(await prisma.review.findMany({ orderBy: { createdAt: 'asc' } })).toMatchObject([
        { id: first.body.id, status, recoversId: null },
        { id: next.body.id, status: 'queued', recoversId: first.body.id },
      ]);
    });

    it.each([
      ['completed', []],
      ['partial', [{ reason: 'diff-too-large', path: 'big.ts' }]],
      ['cancelled', [failed]],
    ] as const)('starts again after a %s review with the gaps %j', async (status, gaps) => {
      stub();
      await requestReview();
      await prisma.review.updateMany({ data: { status, gaps: [...gaps] } });

      expect((await requestReview()).body).toMatchObject({ isNew: true, isRecovery: false });
    });

    it('does not continue a review of another revision', async () => {
      const github = stub();
      await requestReview();
      await prisma.review.updateMany({ data: { status: 'partial', gaps: [failed] } });
      github.pullRequests['1/7'] = { head: 'b' };

      expect((await requestReview()).body).toMatchObject({ headSha: 'b', isRecovery: false });
    });

    it('rejects a user with read access', async () => {
      stub();
      await requestReview();
      await prisma.review.updateMany({ data: { status: 'partial', gaps: [failed] } });
      stub({ effective: 'read' });

      expect((await requestReview()).status).toBe(404);
      expect(await prisma.review.count()).toBe(1);
    });
  });

  it('cancels the active review of an older revision', async () => {
    const github = stub();
    await requestReview();
    github.pullRequests['1/7'] = { head: 'b' };
    await requestReview();

    expect(await prisma.review.findMany({ orderBy: { headSha: 'asc' } })).toMatchObject([
      { headSha: 'a', status: 'cancelled' },
      { headSha: 'b', status: 'queued' },
    ]);
  });

  it.each<[string, Partial<GitHubState>, number]>([
    ['a user with read access', { effective: 'read' }, 404],
    ['write access without a grant', { direct: false }, 404],
    ['a closed pull request', { pullRequests: { '1/7': { head: 'a', state: 'closed' } } }, 409],
    ['a draft', { pullRequests: { '1/7': { head: 'a', draft: true } } }, 409],
    ['a missing pull request', { pullRequests: {} }, 409],
    ['a GitHub outage', { outage: 500 }, 503],
  ])('rejects %s and keeps the timer', async (_name, state, status) => {
    stub(state);
    await schedulePush(115);

    expect((await requestReview()).status).toBe(status);
    expect(await prisma.review.count()).toBe(0);
    expect((await prisma.pullRequest.findFirstOrThrow()).reviewDueAt).toEqual(second(115));
  });

  it.each(['0', '-1', '7a', '99999999999'])('rejects pull request number %s', async (number) => {
    stub();

    expect((await requestReview(number)).status).toBe(400);
  });

  it('rejects a signed-out visitor', async () => {
    stub();
    cookies = '';

    expect((await requestReview()).status).toBe(401);
  });
});

describe('GET /repositories/:repositoryId/pull-requests', () => {
  const list = () =>
    request(app.getHttpServer()).get(`/repositories/${repositoryId}/pull-requests`).set('Cookie', cookies);

  it('lists the open pull requests that are not drafts', async () => {
    stub({
      pullRequests: {
        '1/7': { head: 'a', title: 'Fix checkout' },
        '1/8': { head: 'b', draft: true },
        '1/9': { head: 'c', state: 'closed' },
        '2/1': { head: 'd' },
      },
    });

    expect((await list()).body).toEqual({ pullRequests: [{ number: 7, title: 'Fix checkout' }] });
  });

  it('is hidden from a user with read access', async () => {
    stub({ effective: 'read' });

    expect((await list()).status).toBe(404);
  });
});
