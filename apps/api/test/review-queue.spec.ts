import 'reflect-metadata';
import { getQueueToken } from '@nestjs/bullmq';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Queue } from 'bullmq';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { DueReviews } from '../src/reviews/due-reviews.js';
import { REVIEW_QUEUE, ReviewOutbox } from '../src/reviews/review-outbox.js';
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
const dispatch = () => app.get(ReviewOutbox).dispatch();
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

describe('ADR 0008: hand accepted reviews to the queue', () => {
  async function acceptReview(): Promise<string> {
    stubRepositoryAccess({ pullRequests: { '1/7': { head: 'a' } } });
    await schedule();
    await requestDue(60);
    return (await prisma.review.findFirstOrThrow()).id;
  }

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
});
