import 'reflect-metadata';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { type INestApplicationContext, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  type BackendConfig,
  type Comparison,
  type CurrentPullRequest,
  GitHubApp,
  GitHubRejectedError,
  GitHubUnavailableError,
  PrismaService,
  REVIEW_QUEUE,
} from '@slopslap/backend';
import { Queue } from 'bullmq';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { InlinePublisher } from '../src/reports/inline-publisher.js';
import { SummaryPublisher } from '../src/reports/summary-publisher.js';
import type { Coverage } from '../src/reviews/coverage.js';
import { ReviewExecution } from '../src/reviews/review-execution.js';
import { ReviewProcessor } from '../src/reviews/review-processor.js';
import { ReviewRunner, TransientReviewError } from '../src/reviews/review-runner.js';
import { WorkerModule } from '../src/worker.module.js';
import { openFixture } from './fixtures/changes.js';

const run = vi.fn<ReviewRunner['run']>();
const readPullRequest = vi.fn<() => Promise<CurrentPullRequest>>();
const compare = vi.fn<GitHubApp['compare']>();
const listFiles = vi.fn<GitHubApp['listFiles']>();
const publishInline = vi.fn<InlinePublisher['publish']>();
const publish = vi.fn<SummaryPublisher['publish']>();
const queue = new Queue(REVIEW_QUEUE, { connection: { url: process.env.REDIS_URL! } });

const comparison: Comparison = {
  baseSha: 'fork-point',
  headSha: 'a',
  files: [{ filename: 'src/pay.ts', status: 'modified', changes: 1, patch: '+return total / count;' }],
};

const complete: Coverage = { status: 'completed', filesTotal: 1, filesReviewed: 1, gaps: [] };

let workers: INestApplicationContext[];
let prisma: PrismaService;
let reviewId: string;

async function startWorker(): Promise<INestApplicationContext> {
  const moduleRef = await Test.createTestingModule({ imports: [WorkerModule] })
    .overrideProvider(ReviewRunner)
    .useValue({ run })
    .overrideProvider(SummaryPublisher)
    .useValue({ publish })
    .overrideProvider(InlinePublisher)
    .useValue({ publish: publishInline })
    .overrideProvider(GitHubApp)
    .useValue({ readPullRequest, compare, listFiles })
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
  run.mockResolvedValue(complete);
  publish.mockResolvedValue(true);
  readPullRequest.mockResolvedValue({ headSha: 'a', baseSha: 'main-tip', isEligible: true });
  compare.mockResolvedValue(comparison);
  listFiles.mockResolvedValue(openFixture({ files: { 'src/pay.ts': 'return total / count;' } }));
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
  vi.useRealTimers();
  run.mockReset();
  publish.mockReset();
  publishInline.mockReset();
});

afterAll(async () => {
  await Promise.all(workers.map((worker) => worker.close()));
  await queue.close();
});

const execute = (worker: number) => workers[worker]!.get(ReviewExecution).execute(reviewId);
const review = () => prisma.review.findUniqueOrThrow({ where: { id: reviewId } });
/** Seconds until the review may be sent to the queue again. */
async function retryDelay(): Promise<number> {
  const { dispatchAt, dispatchedAt } = await prisma.outboxEntry.findUniqueOrThrow({ where: { reviewId } });
  expect(dispatchedAt).toBeNull();
  return (dispatchAt.getTime() - Date.now()) / 1000;
}
const enqueue = () => queue.add('review', {}, { jobId: reviewId });

describe('ADR 0008: run each accepted review once', () => {
  it('takes a job from the queue and records the outcome', async () => {
    run.mockImplementation(async () => {
      expect(await review()).toMatchObject({ status: 'running', finishedAt: null });
      return complete;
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
    expect(await review()).toMatchObject({ status: 'failed', attempts: 1 });
  });
});

describe('FR-PR-003: check the pull request before starting', () => {
  it.each([
    ['has a newer revision', { headSha: 'b', baseSha: 'main-tip', isEligible: true }],
    ['is closed or a draft', { headSha: 'a', baseSha: 'main-tip', isEligible: false }],
  ])('cancels the review when the pull request %s', async (_, current) => {
    readPullRequest.mockResolvedValue(current);
    await execute(0);

    expect(run).not.toHaveBeenCalled();
    expect(await review()).toMatchObject({ status: 'cancelled', attempts: 0 });
    // The API decides again what this pull request needs.
    expect((await prisma.pullRequest.findFirstOrThrow()).reviewDueAt).toEqual(expect.any(Date));
  });

  it('cancels the review of a disconnected repository without asking GitHub', async () => {
    readPullRequest.mockClear();
    await prisma.repository.updateMany({ data: { disconnectedAt: new Date() } });
    await execute(0);

    expect(await review()).toMatchObject({ status: 'cancelled' });
    expect(readPullRequest).not.toHaveBeenCalled();
  });

  it('waits without using an attempt when GitHub is unavailable', async () => {
    readPullRequest.mockRejectedValue(new GitHubUnavailableError());
    await execute(0);

    expect(run).not.toHaveBeenCalled();
    expect(await review()).toMatchObject({ status: 'queued', attempts: 0 });
    expect(await retryDelay()).toBeCloseTo(30, 0);
  });
});

describe('M05: give the review the code of its own revision', () => {
  it('reads the revision that was accepted', async () => {
    await execute(0);

    expect(compare).toHaveBeenLastCalledWith(expect.objectContaining({ githubId: '1' }), 'main-tip', 'a');
    expect(listFiles).toHaveBeenLastCalledWith(expect.objectContaining({ githubId: '1' }), 'a');
    const input = run.mock.calls[0]![1];
    expect(input).toMatchObject({ headSha: 'a', bundles: [{ files: [{ path: 'src/pay.ts' }] }], gaps: [] });
    expect(input.sources.get('src/pay.ts')).toBe('return total / count;');
  });

  it('tries again later when GitHub fails while the code is read', async () => {
    compare.mockRejectedValue(new GitHubUnavailableError());
    await expect(execute(0)).rejects.toThrow();

    expect(run).not.toHaveBeenCalled();
    expect(await review()).toMatchObject({ status: 'queued', attempts: 1 });
  });

  it('fails the review when its revision no longer exists', async () => {
    compare.mockResolvedValue(null);
    await expect(execute(0)).rejects.toThrow();

    expect(run).not.toHaveBeenCalled();
    expect(await review()).toMatchObject({ status: 'failed' });
  });
});

describe('NFR-REL-006: retry transient failures at most twice', () => {
  it('waits longer after each failure, then fails the review', async () => {
    run.mockRejectedValue(new TransientReviewError());
    await expect(execute(0)).rejects.toThrow();
    expect(await review()).toMatchObject({ status: 'queued', attempts: 1 });
    expect(await retryDelay()).toSatisfy((delay: number) => delay > 9 && delay <= 15);

    await expect(execute(1)).rejects.toThrow();
    expect(await review()).toMatchObject({ status: 'queued', attempts: 2 });
    expect(await retryDelay()).toSatisfy((delay: number) => delay > 29 && delay <= 45);

    await expect(execute(0)).rejects.toThrow();
    expect(await review()).toMatchObject({ status: 'failed', attempts: 3 });
    await execute(1);
    expect(run).toHaveBeenCalledTimes(3);
  });
});

it('NFR-REL-006: tries again when the database could not be reached', async () => {
  const unreachable = new PrismaService({ databaseUrl: 'postgresql://nobody@127.0.0.1:1/none' } as BackendConfig);
  run.mockImplementationOnce(async () => {
    await unreachable.review.count();
    return complete;
  });
  await execute(0).catch(() => {});

  expect(await review()).toMatchObject({ status: 'queued', attempts: 1, finishedAt: null });
  expect(await retryDelay()).toBeGreaterThan(5);
  await execute(0);
  expect(await review()).toMatchObject({ status: 'completed', attempts: 2 });
});

it('NFR-REL-006: does not try again after a database error that would repeat', async () => {
  run.mockImplementationOnce(async () => {
    await prisma.review.findUniqueOrThrow({ where: { id: 'missing' } });
    return complete;
  });
  await execute(0).catch(() => {});

  expect(await review()).toMatchObject({ status: 'failed', attempts: 1 });
});

it('waits as long as the provider asks', async () => {
  run.mockRejectedValue(new TransientReviewError(600_000));
  await expect(execute(0)).rejects.toThrow();

  expect(await retryDelay()).toBeCloseTo(600, -1);
});

describe('NFR-REL-001: record how much was reviewed', () => {
  it.each(['partial', 'failed'] as const)('saves the coverage of a %s review', async (status) => {
    run.mockResolvedValue({ status, filesTotal: 20, filesReviewed: 17, gaps: [{ reason: 'file-limit' }] });
    await execute(0);

    expect(await review()).toMatchObject({
      status,
      filesTotal: 20,
      filesReviewed: 17,
      gaps: [{ reason: 'file-limit' }],
      finishedAt: expect.any(Date),
      leaseExpiresAt: null,
    });
  });

  it('stores a gap that names an import PostgreSQL would reject', async () => {
    const gap = { reason: 'missing-dependency' as const, path: 'a.ts', specifier: './a\0' };
    run.mockResolvedValue({ ...complete, gaps: [gap] });
    await execute(0);

    expect(await review()).toMatchObject({ status: 'completed', gaps: [{ specifier: './a' }] });
  });
});

describe('FR-REPORT-001: publish the result before the review ends', () => {
  it.each(['completed', 'partial', 'failed'] as const)('publishes a %s result', async (status) => {
    const coverage = { ...complete, status };
    run.mockResolvedValue(coverage);
    publish.mockImplementation(async () => {
      expect((await review()).status).toBe('running');
      return true;
    });
    await execute(0);

    expect(publish).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: reviewId, attempts: 1 }), coverage);
    expect(await review()).toMatchObject({ status, publishedAt: expect.any(Date) });
  });

  it.each([
    ['has a newer revision', { headSha: 'b', baseSha: 'main-tip', isEligible: true }],
    ['was closed', { headSha: 'a', baseSha: 'main-tip', isEligible: false }],
  ])('FR-PR-003: withholds the result when the pull request %s', async (_, current) => {
    run.mockImplementation(async () => {
      readPullRequest.mockResolvedValue(current);
      return complete;
    });
    await execute(0);

    expect(publish).not.toHaveBeenCalled();
    expect(await review()).toMatchObject({ status: 'cancelled', publishedAt: null });
    expect((await prisma.pullRequest.findFirstOrThrow()).reviewDueAt).toEqual(expect.any(Date));
  });

  it('FR-PR-003: withholds the result when the repository was disconnected', async () => {
    run.mockImplementation(async () => {
      await prisma.repository.updateMany({ data: { disconnectedAt: new Date() } });
      return complete;
    });
    await execute(0);

    expect(publish).not.toHaveBeenCalled();
    expect((await review()).status).toBe('cancelled');
  });

  it.each([
    ['the pull request cannot be checked', () => readPullRequest.mockRejectedValue(new GitHubUnavailableError())],
    ['the summary cannot be written', () => publish.mockRejectedValue(new GitHubUnavailableError())],
    ['an inline comment cannot be written', () => publishInline.mockRejectedValue(new GitHubUnavailableError())],
  ])('NFR-REL-006: only publishes again when %s, even after the third attempt', async (_, breakGitHub) => {
    const coverage: Coverage = { status: 'partial', filesTotal: 2, filesReviewed: 1, gaps: [{ reason: 'file-limit' }] };
    run.mockImplementation(async () => {
      breakGitHub();
      return coverage;
    });
    await prisma.review.updateMany({ data: { attempts: 2 } });
    await expect(execute(0)).rejects.toThrow();
    expect(await review()).toMatchObject({ status: 'queued', attempts: 3, outcome: 'partial', finishedAt: null });

    readPullRequest.mockResolvedValue({ headSha: 'a', baseSha: 'main-tip', isEligible: true });
    publish.mockResolvedValue(true);
    publishInline.mockReset();
    await execute(1);
    expect(run).toHaveBeenCalledOnce();
    expect(publish).toHaveBeenLastCalledWith(expect.objectContaining({ id: reviewId }), coverage);
    expect(await review()).toMatchObject({ status: 'partial', attempts: 4, publishedAt: expect.any(Date), filesReviewed: 1 });
  });

  it('gives up after a day, and keeps the result', async () => {
    publish.mockRejectedValue(new GitHubUnavailableError());
    await expect(execute(0)).rejects.toThrow();
    await prisma.review.updateMany({ data: { analyzedAt: new Date(Date.now() - 24 * 60 * 60 * 1000) } });
    await expect(execute(0)).rejects.toThrow();

    expect(await review()).toMatchObject({ status: 'completed', publishedAt: null, finishedAt: expect.any(Date) });
  });

  it('NFR-REL-006: does not try again when GitHub refuses, and keeps the result', async () => {
    publish.mockRejectedValue(new GitHubRejectedError());
    await expect(execute(0)).rejects.toThrow();

    expect(await review()).toMatchObject({ status: 'completed', attempts: 1, publishedAt: null });
  });

  it('waits as long as GitHub asks, and otherwise at most about ten minutes', async () => {
    publish.mockRejectedValue(new GitHubUnavailableError('', { retryAfterMs: 3_600_000 }));
    await expect(execute(0)).rejects.toThrow();
    expect(await retryDelay()).toBeCloseTo(3600, -1);

    publish.mockRejectedValue(new GitHubUnavailableError());
    await prisma.review.updateMany({ data: { attempts: 20 } });
    await expect(execute(0)).rejects.toThrow();
    expect(await retryDelay()).toBeCloseTo(600, -1);
  });
});

describe('FR-REPORT-002: comment on lines after the summary', () => {
  it('passes on the change that was reviewed', async () => {
    publishInline.mockImplementation(async () => expect(publish).toHaveBeenCalledOnce());
    await execute(0);

    expect(publishInline).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: reviewId }),
      run.mock.calls[0]![1],
      expect.any(AbortSignal),
    );
    expect((await review()).status).toBe('completed');
  });

  it('writes no inline comment if the summary was withheld', async () => {
    publish.mockResolvedValue(false);
    await execute(0);
    expect(publishInline).not.toHaveBeenCalled();
  });
});

describe('NFR-REL-007: hold a review only while the worker reports', () => {
  /** Start a review that runs until finish() is called or it is aborted. */
  async function startLongReview() {
    let finish = () => {};
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    run.mockImplementationOnce(
      (_review, _input, signal) =>
        new Promise((resolve, reject) => {
          finish = () => resolve(complete);
          signal.addEventListener('abort', () => reject(new Error('Aborted')));
        }),
    );
    const done = execute(0);
    await vi.waitFor(() => expect(run).toHaveBeenCalledOnce());
    return { done, finish };
  }

  it('extends its claim while the review runs', async () => {
    const { done, finish } = await startLongReview();
    await prisma.review.updateMany({ data: { leaseExpiresAt: new Date(0) } });
    vi.advanceTimersByTime(5000);
    await vi.waitFor(async () => {
      expect((await review()).leaseExpiresAt!.getTime()).toBeGreaterThan(Date.now() + 50_000);
    });

    finish();
    await done;
    expect(await review()).toMatchObject({ status: 'completed', leaseExpiresAt: null });
  });

  it('stops working when the review is cancelled', async () => {
    const { done } = await startLongReview();
    await prisma.review.updateMany({ data: { status: 'cancelled' } });
    vi.advanceTimersByTime(5000);
    await done;

    expect(await review()).toMatchObject({ status: 'cancelled' });
  });

  it('ignores the result of a worker that was replaced', async () => {
    const { done, finish } = await startLongReview();
    // The first worker froze, so another one started attempt 2.
    await prisma.review.updateMany({ data: { attempts: 2 } });
    finish();
    await done;

    expect(await review()).toMatchObject({ status: 'running', attempts: 2 });
  });
});

describe('ADR 0015: keep repository code only while a review needs it', () => {
  setFlagsFromString('--expose-gc');
  const collectGarbage: () => void = runInNewContext('gc');

  /** Watch the input of the next review without keeping it alive. */
  function watchInput(outcome: (signal: AbortSignal) => Promise<Coverage>) {
    const watched: WeakRef<object>[] = [];
    run.mockImplementationOnce((_review, input, signal) => {
      watched.push(new WeakRef(input), new WeakRef(input.sources));
      return outcome(signal);
    });
    return () => {
      collectGarbage();
      return watched.map((ref) => (ref.deref() ? 'in memory' : 'released'));
    };
  }

  async function expectReleased(inspect: () => string[]): Promise<void> {
    // The mocks remember their arguments, which the real services do not.
    run.mockReset();
    publishInline.mockReset();
    await vi.waitFor(() => expect(inspect()).toEqual(['released', 'released']));
  }

  it('releases the code when the review completes, but not before', async () => {
    let finish = () => {};
    const inspect = watchInput(() => new Promise((resolve) => (finish = () => resolve(complete))));
    const done = execute(0);
    await vi.waitFor(() => expect(run).toHaveBeenCalledOnce());
    expect(inspect()).toEqual(['in memory', 'in memory']);

    finish();
    await done;
    expect((await review()).status).toBe('completed');
    await expectReleased(inspect);
  });

  it.each([
    ['fails', new Error(), 'failed'],
    ['will be retried', new TransientReviewError(), 'queued'],
  ])('releases the code when the review %s', async (_, error, status) => {
    const inspect = watchInput(() => Promise.reject(error));
    await expect(execute(0)).rejects.toThrow();

    expect((await review()).status).toBe(status);
    await expectReleased(inspect);
  });

  it('releases the code when the review is cancelled', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const inspect = watchInput(
      (signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('Aborted')))),
    );
    const done = execute(0);
    await vi.waitFor(() => expect(run).toHaveBeenCalledOnce());
    await prisma.review.updateMany({ data: { status: 'cancelled' } });
    vi.advanceTimersByTime(5000);
    await done;

    expect((await review()).status).toBe('cancelled');
    vi.useRealTimers();
    await expectReleased(inspect);
  });
});

describe('worker shutdown', () => {
  it('finishes the review in progress first', async () => {
    const worker = await startWorker();
    // Leave this worker as the only one that can take the job.
    await Promise.all(workers.map((other) => other.close()));
    let finish = () => {};
    run.mockImplementation(() => new Promise((resolve) => (finish = () => resolve(complete))));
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
