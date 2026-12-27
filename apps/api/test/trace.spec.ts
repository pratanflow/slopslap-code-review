import 'reflect-metadata';
import { createHmac, randomUUID } from 'node:crypto';
import { getQueueToken } from '@nestjs/bullmq';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { CONFIG, JsonLogger, PrismaService, REVIEW_QUEUE, type TraceEvent } from '@slopslap/backend';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { type Config, loadConfig } from '../src/config/config.js';
import { configureApp } from '../src/configure-app.js';
import { Reports } from '../src/reviews/reports.js';
import { DueReviews } from '../src/reviews/due-reviews.js';
import { ReviewOutbox } from '../src/reviews/review-outbox.js';
import { ReviewRecovery } from '../src/reviews/review-recovery.js';
import { stubRepositoryAccess } from './fake-github.js';
import { alice, type GitHubProfile, readCookies, returnFromGitHub, signIn, startSignIn, WEB_URL } from './sign-in.js';

const bob: GitHubProfile = { id: 102, login: 'bob', email: 'bob@example.com' };

let app: INestApplication;
let prisma: PrismaService;
let queue: Queue;
let repositoryId: string;
let lines: string[];

// Bob is an operator without any access to a repository. Alice is the administrator of one.
beforeAll(async () => {
  lines = [];
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .setLogger(new JsonLogger('api', (line) => lines.push(line)))
    .overrideProvider(CONFIG)
    .useValue(loadConfig({ ...process.env, OPERATOR_GITHUB_IDS: String(bob.id) }))
    .compile();
  app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  prisma = app.get(PrismaService);
  queue = app.get(getQueueToken(REVIEW_QUEUE), { strict: false });
});

beforeEach(async () => {
  await queue.obliterate({ force: true });
  await prisma.webhookDelivery.deleteMany();
  await prisma.repository.deleteMany();
  await prisma.user.deleteMany();
  ({ id: repositoryId } = await prisma.repository.create({
    data: { githubId: '1', installationId: '555', owner: 'acme', name: 'repo-1' },
  }));
  lines = [];
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
afterAll(async () => {
  await queue.obliterate({ force: true });
  await app.close();
});

const events = () => lines.map((line) => JSON.parse(line));
const get = (path: string, cookies = '') => request(app.getHttpServer()).get(path).set('Cookie', cookies);
/** The log is written when the connection closes, which can be shortly after the answer arrives. */
const logged = (fields: object) => vi.waitFor(() => expect(events()).toContainEqual(expect.objectContaining(fields)));

async function deliver(action: string): Promise<string> {
  const body = JSON.stringify({ action, number: 7, repository: { id: 1 } });
  const signature = createHmac('sha256', process.env.GITHUB_WEBHOOK_SECRET!).update(body).digest('hex');
  const response = await request(app.getHttpServer())
    .post('/webhooks/github')
    .set({
      'Content-Type': 'application/json',
      'X-GitHub-Delivery': randomUUID(),
      'X-GitHub-Event': 'pull_request',
      'X-Hub-Signature-256': `sha256=${signature}`,
    })
    .send(body);
  expect(response.status).toBe(200);
  return response.headers['x-request-id']!;
}

describe('NFR-OBS-001: follow a review from the event that triggered it', () => {
  it('connects the last push with the review, its delay, and the queue', async () => {
    const github = stubRepositoryAccess({ pullRequests: { '1/7': { head: 'a' } } });
    const first = await deliver('opened');
    github.pullRequests['1/7'] = { head: 'b' };
    const last = await deliver('synchronize');
    expect(last).not.toBe(first);
    const { triggeredAt } = await prisma.pullRequest.findFirstOrThrow();
    await app.get(DueReviews).request(new Date(Date.now() + 61_000));
    await app.get(ReviewOutbox).dispatch(new Date());

    const review = await prisma.review.findFirstOrThrow({ include: { trace: { orderBy: { startedAt: 'asc' } } } });
    expect(review).toMatchObject({
      headSha: 'b',
      requestId: last,
      trigger: 'event',
      trace: [
        { operation: 'debounce', attempt: 0, startedAt: triggeredAt, finishedAt: review.createdAt },
        { operation: 'dispatch', attempt: 1, outcome: 'succeeded', category: null },
      ],
    });
    await logged({ operation: 'POST /webhooks/github', status: 200, requestId: last });
    await logged({ operation: 'dispatch', reviewId: review.id, requestId: last });
  });

  it('connects a review with the user request that asked for it', async () => {
    const cookies = readCookies(await signIn(app, alice));
    stubRepositoryAccess({ direct: true, effective: 'write', pullRequests: { '1/7': { head: 'a' } } });
    const { status, headers } = await request(app.getHttpServer())
      .post(`/repositories/${repositoryId}/pull-requests/7/reviews`)
      .set({ Cookie: cookies, Origin: WEB_URL, 'X-Request-Id': 'chosen-by-the-client' });

    expect(status).toBe(202);
    expect(headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(await prisma.review.findFirst()).toMatchObject({ requestId: headers['x-request-id'], trigger: 'manual' });
  });

  it('records once that a worker stopped without a sign', async () => {
    const startedAt = new Date(Date.now() - 90_000);
    const leaseExpiresAt = new Date(Date.now() - 1000);
    const { id } = await prisma.review.create({
      data: {
        headSha: 'a',
        status: 'running',
        attempts: 1,
        startedAt,
        leaseExpiresAt,
        pullRequest: { create: { number: 7, repositoryId } },
      },
    });
    await Promise.all([1, 2].map(() => app.get(ReviewRecovery).recover(new Date())));

    expect(await prisma.traceEvent.findMany()).toMatchObject([
      { reviewId: id, attempt: 1, operation: 'attempt', outcome: 'failed', category: 'interrupted', startedAt },
    ]);
    // The worker was last seen when it extended its claim, one minute before the claim ended.
    const [{ finishedAt }] = (await prisma.traceEvent.findMany()) as [TraceEvent];
    expect(finishedAt).toEqual(new Date(leaseExpiresAt.getTime() - 60_000));
  });

  it('logs the route of a request, but not its address', async () => {
    const { cookies } = await startSignIn(app);
    await get('/repositories/MARKER/reviews?after=MARKER');
    await get('/MARKER');
    await returnFromGitHub(app, cookies, { code: 'MARKER', state: 'MARKER' });

    await logged({ operation: 'GET /repositories/:repositoryId/reviews', outcome: 'rejected', status: 401 });
    await logged({ operation: 'GET unknown path', status: 404 });
    await logged({ operation: 'GET /api/auth' });
    expect(lines.join('')).not.toContain('MARKER');
  });
});

describe('NFR-OBS-004: keep content out of the log', () => {
  it('does not log the message of an unexpected error', async () => {
    const cookies = readCookies(await signIn(app, alice));
    stubRepositoryAccess({ direct: true });
    vi.spyOn(app.get(Reports, { strict: false }), 'list').mockRejectedValue(new Error('MARKER'));
    const printed = [vi.spyOn(process.stdout, 'write'), vi.spyOn(console, 'error'), vi.spyOn(console, 'log')];
    const response = await get(`/repositories/${repositoryId}/reviews`, cookies);

    expect(response.status).toBe(500);
    await logged({ status: 500, outcome: 'failed', severity: 'warning' });
    await logged({ operation: 'ExceptionsHandler', error: 'Error', requestId: response.headers['x-request-id'] });
    expect(lines.join('') + response.text + JSON.stringify(printed.map(({ mock }) => mock.calls))).not.toContain('MARKER');
  });

  it('does not let Better Auth print a failed sign-in', async () => {
    const printed = (['log', 'warn', 'error'] as const).map((method) => vi.spyOn(console, method));
    const { state, cookies } = await startSignIn(app);
    vi.stubGlobal('fetch', async () => {
      throw new Error('MARKER');
    });
    await returnFromGitHub(app, cookies, { code: 'MARKER', state });

    await logged({ operation: 'sign-in', outcome: 'failed' });
    expect(lines.join('')).not.toContain('MARKER');
    expect(printed.flatMap(({ mock }) => mock.calls)).toEqual([]);
  });
});

describe('FR-DASH-004: show traces only to operators', () => {
  async function saveReview() {
    const times = { startedAt: new Date(1000), finishedAt: new Date(3500) };
    const trace = { attempt: 1, operation: 'verification', outcome: 'failed', category: 'unusable', ...times } as const;
    const pullRequest = { create: { number: 7, repositoryId } };
    return prisma.review.create({ data: { headSha: 'a', requestId: 'q1', pullRequest, trace: { create: trace } } });
  }

  it('shows an operator the steps, and nothing about the repository or the result', async () => {
    const { id, createdAt } = await saveReview();
    const cookies = readCookies(await signIn(app, bob));
    const expected = {
      id,
      requestId: 'q1',
      status: 'queued',
      attempts: 0,
      createdAt: createdAt.toISOString(),
      finishedAt: null,
      steps: [
        {
          attempt: 1,
          operation: 'verification',
          outcome: 'failed',
          category: 'unusable',
          startedAt: '1970-01-01T00:00:01.000Z',
          finishedAt: '1970-01-01T00:00:03.500Z',
          durationMs: 2500,
        },
      ],
    };

    expect((await get(`/operations/reviews/${id}`, cookies)).body).toEqual(expected);
    expect((await get('/operations/reviews?requestId=q1', cookies)).body).toEqual({ reviews: [expected] });
    expect((await get('/operations/reviews?requestId=q2', cookies)).body).toEqual({ reviews: [] });
    expect((await get('/operations/reviews?requestId=', cookies)).status).toBe(400);
    expect((await get('/operations/reviews/unknown', cookies)).status).toBe(404);
  });

  it('gives an operator no access to the report', async () => {
    const { id } = await saveReview();
    const cookies = readCookies(await signIn(app, alice));
    // Alice is an operator here, and GitHub gives her no permission on the repository.
    const { operatorGithubIds } = app.get<Config>(CONFIG);
    operatorGithubIds.push(String(alice.id));
    try {
      stubRepositoryAccess();
      expect((await get(`/operations/reviews/${id}`, cookies)).status).toBe(200);
      expect((await get(`/repositories/${repositoryId}/reviews/${id}`, cookies)).status).toBe(404);
    } finally {
      operatorGithubIds.pop();
    }
  });

  it('hides them from a repository administrator and a visitor', async () => {
    const { id } = await saveReview();
    const cookies = readCookies(await signIn(app, alice));
    stubRepositoryAccess({ direct: true, effective: 'admin' });
    for (const path of [`/operations/reviews/${id}`, `/OPERATIONS/reviews/${id}/`, '/operations/reviews?requestId=q1']) {
      expect((await get(path, cookies)).status).toBe(404);
      expect((await get(path)).status).toBe(404);
    }
  });
});
