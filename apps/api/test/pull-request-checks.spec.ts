import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { GitHubApp, PrismaService } from '@slopslap/backend';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';
import { DueReviews } from '../src/reviews/due-reviews.js';
import { PullRequestChecks } from '../src/reviews/pull-request-checks.js';
import { ReviewSchedule } from '../src/reviews/review-schedule.js';
import { type GitHubState, stubRepositoryAccess } from './fake-github.js';

let app: INestApplication;
let prisma: PrismaService;
let checks: PullRequestChecks;
let github: GitHubState;

const START = Date.UTC(2027, 0, 1, 10);
const second = (count: number) => new Date(START + count * 1000);

beforeAll(async () => {
  app = (await Test.createTestingModule({ imports: [AppModule] }).compile()).createNestApplication();
  configureApp(app);
  await app.init();
  prisma = app.get(PrismaService);
});

beforeEach(async () => {
  await prisma.repository.deleteMany();
  await prisma.auditEvent.deleteMany();
  await prisma.repository.create({ data: { githubId: '1', installationId: '555', owner: 'acme', name: 'repo-1' } });
  github = stubRepositoryAccess();
  // Without what an earlier test learned.
  restart();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
afterAll(() => app.close());

function restart(): void {
  const { config } = app.get(GitHubApp) as unknown as { config: ConstructorParameters<typeof GitHubApp>[0] };
  const client = new GitHubApp(config);
  checks = new PullRequestChecks(prisma, client, new ReviewSchedule(prisma, client));
}
const checkAt = (count: number) => checks.checkDue(second(count));
const find = (number = 7) =>
  prisma.pullRequest.findFirst({ where: { number }, select: { scheduledSha: true, reviewDueAt: true } });
const reviewsOf = (number = 7) =>
  prisma.review.findMany({ where: { pullRequest: { number } }, orderBy: { createdAt: 'asc' } });
/** Start the reviews that are due, as the API does every second. */
const startDue = (count: number) => app.get(DueReviews).request(second(count));

describe('FR-PR-001 without webhooks', () => {
  it('leaves alone what was open when the repository was connected', async () => {
    github.pullRequests['1/7'] = { head: 'a' };
    await checkAt(0);
    await checkAt(60);
    expect(await find()).toEqual({ scheduledSha: null, reviewDueAt: null });

    github.pullRequests['1/7'] = { head: 'b' };
    await checkAt(120);
    expect(await find()).toEqual({ scheduledSha: 'b', reviewDueAt: second(180) });
  });

  it('schedules a new pull request at once, and only once', async () => {
    await checkAt(0);
    github.pullRequests['1/7'] = { head: 'a' };
    await checkAt(60);
    expect(await find()).toEqual({ scheduledSha: 'a', reviewDueAt: second(60) });

    await startDue(60);
    // Something else changed, such as a comment, so GitHub sends the whole list again.
    github.pullRequests['1/7'].title = 'new';
    await checkAt(120);
    await startDue(200);
    expect(await reviewsOf()).toMatchObject([{ headSha: 'a', trigger: 'event', requestId: null }]);
  });

  it('waits for a draft, and reviews it once it is ready', async () => {
    github.pullRequests['1/7'] = { head: 'a', draft: true };
    await checkAt(0);
    github.pullRequests['1/7'].head = 'b';
    await checkAt(60);
    expect(await find()).toBeNull();

    github.pullRequests['1/7'].draft = false;
    await checkAt(120);
    expect(await find()).toEqual({ scheduledSha: 'b', reviewDueAt: second(120) });
  });

  it('reviews an old pull request that is opened again', async () => {
    github.pullRequests['1/7'] = { head: 'a' };
    await checkAt(0);
    github.pullRequests['1/7'].state = 'closed';
    await checkAt(60);
    github.pullRequests['1/7'].state = 'open';
    await checkAt(120);
    expect(await find()).toEqual({ scheduledSha: 'a', reviewDueAt: second(120) });
  });

  it('finds what was opened while Slopslap did not run', async () => {
    await checkAt(0);
    github.pullRequests['1/7'] = { head: 'a' };
    restart();
    await checkAt(5000);
    expect(await find()).toMatchObject({ scheduledSha: 'a' });
  });

  it('reads more than one page of open pull requests', async () => {
    await checkAt(0);
    for (let number = 1; number <= 130; number++) github.pullRequests[`1/${number}`] = { head: `sha-${number}` };
    await checkAt(60);
    expect(await prisma.pullRequest.count({ where: { reviewDueAt: { not: null } } })).toBe(130);
  });
});

describe('FR-PR-002 and FR-PR-003 without webhooks', () => {
  beforeEach(async () => {
    await checkAt(0);
    github.pullRequests['1/7'] = { head: 'a' };
    await checkAt(60);
  });

  it('waits after a push, and stops the review of the earlier revision', async () => {
    await startDue(60);
    github.pullRequests['1/7']!.head = 'b';
    await checkAt(120);
    expect(await find()).toEqual({ scheduledSha: 'b', reviewDueAt: second(180) });
    expect(await reviewsOf()).toMatchObject([{ headSha: 'a', status: 'cancelled' }]);

    await startDue(180);
    expect(await reviewsOf()).toMatchObject([{ headSha: 'a' }, { headSha: 'b', status: 'queued' }]);
  });

  it.each([{ state: 'closed' as const }, { draft: true }])('stops the review after %j', async (change) => {
    await startDue(60);
    Object.assign(github.pullRequests['1/7']!, change);
    await checkAt(120);
    expect(await reviewsOf()).toMatchObject([{ status: 'cancelled' }]);
  });

  it('starts one review if a webhook reports the same revision', async () => {
    const repository = await prisma.repository.findFirstOrThrow();
    const schedule = app.get(ReviewSchedule);
    github.pullRequests['1/7']!.head = 'b';
    const fromWebhook = await schedule.compare(repository, 7, 'push', second(100));
    await prisma.$transaction((tx) => schedule.apply(tx, fromWebhook!));
    await checkAt(120);
    expect(await find()).toEqual({ scheduledSha: 'b', reviewDueAt: second(160) });
    await startDue(160);
    await checkAt(180);
    await startDue(300);
    expect(await reviewsOf()).toHaveLength(1);
  });
});

describe('ADR 0022: the use of the limit of GitHub', () => {
  it('NFR-PERF-006: asks about once a minute, and an unchanged answer counts nothing', async () => {
    github.pullRequests['1/7'] = { head: 'a' };
    await checkAt(0);
    // The first answer after the baseline.
    await checkAt(60);
    github.counted.length = 0;
    // Every second, as in the API, would take too long on a slow machine.
    for (let count = 65; count < 360; count += 5) await checkAt(count);
    expect(github.counted).toEqual([]);
    const fetch = vi.spyOn(globalThis, 'fetch');
    for (let count = 360; count < 480; count += 5) await checkAt(count);
    expect(fetch.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(fetch.mock.calls.length).toBeLessThanOrEqual(3);
  });

  it('stays cheap for the database while it knows little about the tables', async () => {
    // As soon after the installation: only one of the tables has statistics.
    await prisma.$executeRaw`TRUNCATE "RepositoryCheck"`;
    await prisma.$executeRaw`ANALYZE "Repository"`;
    await checkAt(0);
    const startedAt = performance.now();
    for (let count = 1; count <= 30; count++) await checkAt(count);
    // One question that joined the tables three times took 100 ms, every second.
    expect(performance.now() - startedAt).toBeLessThan(1500);
  });

  it('asks less often when little is left', async () => {
    github.remaining = 0.1;
    await checkAt(0);
    const { dueAt } = await prisma.repositoryCheck.findFirstOrThrow();
    expect(dueAt).toEqual(second(300));
  });

  it('waits as long as GitHub says, with all repositories of the installation', async () => {
    const other = { githubId: '2', installationId: '555', owner: 'acme', name: 'repo-2' };
    await prisma.repository.create({ data: other });
    github.installed = [1, 2];
    await checkAt(0);
    vi.stubGlobal('fetch', async () => Response.json({}, { status: 429, headers: { 'retry-after': '900' } }));
    await checkAt(60);
    expect(await prisma.repositoryCheck.findMany({ select: { dueAt: true } })).toEqual([
      { dueAt: second(960) },
      { dueAt: second(960) },
    ]);
  });
});

describe('when something is wrong', () => {
  it('disconnects a repository that the App was removed from', async () => {
    await checkAt(0);
    github.installed = [];
    // GitHub ends the old token at the same time.
    github.firstToken = 1;
    await checkAt(60);
    expect(await prisma.repository.findFirst()).toMatchObject({ disconnectedAt: expect.any(Date) });
    expect(await prisma.auditEvent.findMany()).toMatchObject([{ action: 'disconnect', outcome: 'succeeded' }]);
  });

  it('continues with a new token if the old one ends', async () => {
    await checkAt(0);
    github.firstToken = 1;
    github.pullRequests['1/7'] = { head: 'a' };
    await checkAt(60);
    expect(await find()).toMatchObject({ scheduledSha: 'a' });
  });

  it('keeps a repository connected during an outage, and catches up', async () => {
    await checkAt(0);
    github.pullRequests['1/7'] = { head: 'a' };
    github.outage = 503;
    await checkAt(60);
    expect(await prisma.repository.findFirst()).toMatchObject({ disconnectedAt: null });
    github.outage = undefined;
    await checkAt(120);
    expect(await find()).toMatchObject({ scheduledSha: 'a' });
  });

  it('checks everything again if a change could not be saved', async () => {
    await checkAt(0);
    github.pullRequests['1/7'] = { head: 'a' };
    vi.spyOn(ReviewSchedule.prototype, 'apply').mockRejectedValueOnce(new Error('No database'));
    await checkAt(60);
    expect(await find()).toMatchObject({ scheduledSha: null });
    await checkAt(120);
    expect(await find()).toMatchObject({ scheduledSha: 'a' });
  });

  it('checks each repository once if two API processes run', async () => {
    await checkAt(0);
    github.pullRequests['1/7'] = { head: 'a' };
    const first = checks;
    restart();
    github.counted.length = 0;
    await Promise.all([first.checkDue(second(60)), checks.checkDue(second(60))]);
    expect(github.counted).toHaveLength(1);
  });
});
