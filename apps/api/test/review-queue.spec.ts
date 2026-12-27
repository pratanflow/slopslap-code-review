import 'reflect-metadata';
import { getQueueToken } from '@nestjs/bullmq';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService, REVIEW_QUEUE } from '@slopslap/backend';
import type { Queue } from 'bullmq';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { DueReviews } from '../src/reviews/due-reviews.js';
import { ReviewOutbox } from '../src/reviews/review-outbox.js';
import { ReviewRecovery } from '../src/reviews/review-recovery.js';
import { stubRepositoryAccess } from './fake-github.js';

const START = Date.UTC(2027, 0, 1, 10);
const second = (count: number) => new Date(START + count * 1000);

let app: INestApplication;
let prisma: PrismaService;
let queue: Queue;
let repositoryId: string;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication();
  await app.init();
  prisma = app.get(PrismaService);
  queue = app.get(getQueueToken(REVIEW_QUEUE));
});

beforeEach(async () => {
  await queue.obliterate({ force: true });
  await prisma.repository.deleteMany();
  ({ id: repositoryId } = await prisma.repository.create({
    data: { githubId: '1', installationId: '555', owner: 'acme', name: 'repo-1' },
  }));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await app.close();
});

/** Schedule a review of revision "a" for second 60. */
async function schedule(number = 7): Promise<void> {
  await prisma.pullRequest.create({
    data: { repositoryId, number, scheduledSha: 'a', reviewDueAt: second(60) },
  });
}

const requestDue = (count: number) => app.get(DueReviews).request(second(count));
const dispatch = () => app.get(ReviewOutbox).dispatch(new Date());
const queuedIds = async () => (await queue.getJobs(['waiting'])).map(({ id }) => id);
const dueAt = async () => (await prisma.pullRequest.findFirstOrThrow()).reviewDueAt;

describe('FR-PR-002: request a review when its delay ends', () => {
  it('requests nothing before the deadline and exactly one review after it', async () => {
    stubRepositoryAccess({ pullRequests: { '1/7': { head: 'a' } } });
    await schedule();
    await requestDue(59);
    expect(await prisma.review.count()).toBe(0);

    await requestDue(60);
    await requestDue(61);
    expect(await prisma.review.findMany({ include: { outboxEntry: true } })).toMatchObject([
      { headSha: 'a', outboxEntry: { dispatchedAt: null } },
    ]);
  });

  it('requests one review when two API processes find it at the same time', async () => {
    stubRepositoryAccess({ pullRequests: { '1/7': { head: 'a' } } });
    await schedule();
    await Promise.all([requestDue(60), requestDue(60)]);

    expect(await prisma.review.count()).toBe(1);
  });

  it('starts a new delay when GitHub reports a newer revision', async () => {
    stubRepositoryAccess({ pullRequests: { '1/7': { head: 'b' } } });
    await schedule();
    await requestDue(60);
    expect(await prisma.review.count()).toBe(0);

    await requestDue(120);
    expect(await prisma.review.findMany()).toMatchObject([{ headSha: 'b' }]);
  });

  it('asks again later when GitHub cannot confirm the revision', async () => {
    const github = stubRepositoryAccess({ outage: 500, pullRequests: { '1/7': { head: 'a' } } });
    await schedule();
    await requestDue(60);
    expect(await prisma.review.count()).toBe(0);
    expect(await dueAt()).toEqual(second(90));

    github.outage = undefined;
    await requestDue(90);
    expect(await prisma.review.count()).toBe(1);
  });
});

describe('FR-PR-003: a waiting review does not start', () => {
  it.each([
    ['closed', { head: 'a', state: 'closed' as const }],
    ['a draft', { head: 'a', draft: true }],
  ])('when the pull request is %s', async (_, pull) => {
    stubRepositoryAccess({ pullRequests: { '1/7': pull } });
    await schedule();
    await requestDue(60);

    expect(await prisma.review.count()).toBe(0);
    expect(await dueAt()).toBeNull();
  });

  it('when the repository was disconnected during the delay', async () => {
    stubRepositoryAccess({ pullRequests: { '1/7': { head: 'a' } } });
    await schedule();
    await prisma.repository.updateMany({ data: { disconnectedAt: second(30) } });
    await requestDue(60);

    expect(await prisma.review.count()).toBe(0);
    expect(await dueAt()).toBeNull();
  });
});

/** Accept a review of revision "a" of pull request 7. */
async function acceptReview(): Promise<string> {
  stubRepositoryAccess({ pullRequests: { '1/7': { head: 'a' } } });
  await schedule();
  await requestDue(60);
  return (await prisma.review.findFirstOrThrow()).id;
}

const review = () => prisma.review.findFirstOrThrow();

describe('ADR 0008: hand accepted reviews to the queue', () => {

  it('queues the review once, and sends Redis only its ID', async () => {
    const id = await acceptReview();
    await dispatch();
    await dispatch();

    expect(await queuedIds()).toEqual([id]);
    expect((await queue.getJob(id))?.data).toEqual({});
  });

  it('keeps the review while Redis is unavailable and queues it afterwards', async () => {
    const id = await acceptReview();
    vi.spyOn(queue, 'add').mockRejectedValueOnce(new Error('Connection is closed.'));
    await dispatch();
    expect(await queuedIds()).toEqual([]);
    expect(await prisma.outboxEntry.count({ where: { dispatchedAt: null } })).toBe(1);

    await dispatch();
    expect(await queuedIds()).toEqual([id]);
  });

  it('does not queue a second job when the process stopped before recording the first', async () => {
    const id = await acceptReview();
    await dispatch();
    // The job reached Redis, but the note about it was lost.
    await prisma.outboxEntry.updateMany({ data: { dispatchedAt: null } });
    await dispatch();

    expect(await queuedIds()).toEqual([id]);
  });

  it('waits until the time of a retry', async () => {
    await acceptReview();
    await prisma.outboxEntry.updateMany({ data: { dispatchAt: new Date(Date.now() + 5000) } });
    await dispatch();

    expect(await queuedIds()).toEqual([]);
  });

  it('queues a review again when Redis has lost its job', async () => {
    const id = await acceptReview();
    await dispatch();
    await queue.obliterate({ force: true });
    const restore = (ageMs: number) => app.get(ReviewOutbox).restoreLost(new Date(Date.now() + ageMs));

    // The job may still be on its way to a worker.
    await restore(0);
    await dispatch();
    expect(await queuedIds()).toEqual([]);

    await restore(61_000);
    await dispatch();
    expect(await queuedIds()).toEqual([id]);

    // The job is waiting, so there is nothing to restore.
    await restore(122_000);
    expect(await prisma.outboxEntry.count({ where: { dispatchedAt: null } })).toBe(0);
  });
});

describe('NFR-REL-007: recover interrupted reviews', () => {
  const recover = (count: number) => app.get(ReviewRecovery).recover(second(count));
  const start = (attempts: number) =>
    prisma.review.updateMany({ data: { status: 'running', attempts, leaseExpiresAt: second(120) } });

  it('queues the review again only after its worker has stopped reporting', async () => {
    const id = await acceptReview();
    await dispatch();
    // The interrupted worker had already taken the job, and Redis still remembers it.
    await start(1);
    await recover(119);
    expect(await review()).toMatchObject({ status: 'running' });

    await recover(120);
    await dispatch();
    expect(await review()).toMatchObject({ status: 'queued', attempts: 1, leaseExpiresAt: null });
    expect(await queuedIds()).toEqual([id]);
    expect(await prisma.outboxEntry.count({ where: { dispatchedAt: null } })).toBe(0);
  });

  it('fails the review when its third attempt is interrupted', async () => {
    await acceptReview();
    await start(3);
    await recover(120);

    expect(await review()).toMatchObject({ status: 'failed', finishedAt: expect.any(Date) });
  });

  it('queues a review again that was interrupted while it published, even on its third attempt', async () => {
    await acceptReview();
    await prisma.review.updateMany({ data: { outcome: 'partial', analyzedAt: new Date() } });
    await start(3);
    await recover(120);

    expect(await review()).toMatchObject({ status: 'queued', attempts: 3, outcome: 'partial' });
  });

  it('keeps the result if it could not be published for a day', async () => {
    const analyzedAt = new Date(Date.now() - 24 * 60 * 60 * 1000);
    await acceptReview();
    await prisma.review.updateMany({ data: { outcome: 'partial', analyzedAt } });
    await start(3);
    await recover(120);

    expect(await review()).toMatchObject({ status: 'partial', publishedAt: null });
  });
});

describe('FR-PR-003: cancel accepted reviews that became obsolete', () => {
  it.each(['queued', 'running'] as const)('cancels a %s review when its repository is disconnected', async (status) => {
    await acceptReview();
    await prisma.review.updateMany({ data: { status } });
    await prisma.repository.updateMany({ data: { disconnectedAt: second(70) } });
    await requestDue(71);
    await dispatch();

    expect(await review()).toMatchObject({ status: 'cancelled', finishedAt: expect.any(Date) });
    expect(await queuedIds()).toEqual([]);
  });

  it('leaves a completed review unchanged', async () => {
    await acceptReview();
    await prisma.review.updateMany({ data: { status: 'completed' } });
    await prisma.repository.updateMany({ data: { disconnectedAt: second(70) } });
    await requestDue(71);

    expect(await review()).toMatchObject({ status: 'completed' });
  });
});
