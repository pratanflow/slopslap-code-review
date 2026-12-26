import 'reflect-metadata';
import { type INestApplicationContext, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService, REVIEW_QUEUE } from '@slopslap/backend';
import { Queue } from 'bullmq';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReviewExecution } from '../src/reviews/review-execution.js';
import { ReviewProcessor } from '../src/reviews/review-processor.js';
import { ReviewRunner } from '../src/reviews/review-runner.js';
import { WorkerModule } from '../src/worker.module.js';

const run = vi.fn<ReviewRunner['run']>();
const queue = new Queue(REVIEW_QUEUE, { connection: { url: process.env.REDIS_URL! } });

let workers: INestApplicationContext[];
let prisma: PrismaService;
let reviewId: string;

async function startWorker(): Promise<INestApplicationContext> {
  const moduleRef = await Test.createTestingModule({ imports: [WorkerModule] })
    .overrideProvider(ReviewRunner)
    .useValue({ run })
    .compile();
  return moduleRef.init();
}

beforeAll(async () => {
  Logger.overrideLogger(false);
  await queue.obliterate({ force: true });
  // Two worker processes, as in production. Each has its own database and Redis connections.
  workers = await Promise.all([startWorker(), startWorker()]);
  prisma = workers[0]!.get(PrismaService);
});

beforeEach(async () => {
  await prisma.repository.deleteMany();
  const review = await prisma.review.create({
    data: {
      headSha: 'a',
      pullRequest: {
        create: {
          number: 7,
          repository: { create: { githubId: '1', installationId: '555', owner: 'acme', name: 'repo-1' } },
        },
      },
    },
  });
  reviewId = review.id;
});

afterEach(() => {
  vi.unstubAllEnvs();
  run.mockReset();
});

afterAll(async () => {
  await Promise.all(workers.map((worker) => worker.close()));
  await queue.close();
});

const execute = (worker: number) => workers[worker]!.get(ReviewExecution).execute(reviewId);
const review = () => prisma.review.findUniqueOrThrow({ where: { id: reviewId } });
const enqueue = () => queue.add('review', {}, { jobId: reviewId });

describe('ADR 0008: run each accepted review once', () => {
  it('takes a job from the queue and records the outcome', async () => {
    run.mockImplementation(async () => {
      expect(await review()).toMatchObject({ status: 'running', finishedAt: null });
    });
    await enqueue();

    await vi.waitFor(async () => {
      expect(await review()).toMatchObject({
        status: 'completed',
        startedAt: expect.any(Date),
        finishedAt: expect.any(Date),
      });
    }, 5000);
    expect(run).toHaveBeenCalledOnce();
    expect(run.mock.calls[0]![0]).toMatchObject({ id: reviewId, headSha: 'a' });
  });

  it('runs the review once when workers receive it at the same time', async () => {
    await Promise.all([execute(0), execute(1), execute(0), execute(1), execute(0), execute(1)]);

    expect(run).toHaveBeenCalledOnce();
    expect((await review()).status).toBe('completed');
  });

  it('does not run a completed review again', async () => {
    await execute(0);
    await execute(1);

    expect(run).toHaveBeenCalledOnce();
  });

  it('ignores a review that was deleted with its repository', async () => {
    await prisma.repository.deleteMany();
    await execute(0);

    expect(run).not.toHaveBeenCalled();
  });

  it('does not report a failed review as completed, and keeps the cause out of Redis', async () => {
    run.mockRejectedValue(new Error('const password = "hunter2"'));
    await enqueue();

    await vi.waitFor(async () => {
      expect((await queue.getJob(reviewId))?.failedReason).toBe('The review did not finish.');
    }, 5000);
    expect(JSON.stringify(await queue.getJob(reviewId))).not.toContain('hunter2');
    expect(await review()).toMatchObject({ status: 'running', finishedAt: null });
  });
});

describe('worker shutdown', () => {
  it('finishes the review in progress first', async () => {
    const worker = await startWorker();
    // Leave this worker as the only one that can take the job.
    await Promise.all(workers.map((other) => other.close()));
    let finish = () => {};
    run.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)));
    await enqueue();
    await vi.waitFor(() => expect(run).toHaveBeenCalledOnce(), 5000);

    const closed = worker.close();
    finish();
    await closed;

    workers = [await startWorker()];
    prisma = workers[0]!.get(PrismaService);
    expect((await review()).status).toBe('completed');
  });

  it('stops while Redis is unavailable', async () => {
    vi.stubEnv('REDIS_URL', 'redis://localhost:1');
    const worker = await startWorker();
    await vi.waitFor(() => expect(worker.get(ReviewProcessor).isRedisDown).toBe(true));

    await worker.close();
  });
});
