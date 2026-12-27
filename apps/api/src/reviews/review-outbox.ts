import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { inContext, PrismaService, recordStep, REVIEW_QUEUE } from '@slopslap/backend';
import type { Queue } from 'bullmq';

const BATCH_SIZE = 100;
const TIMEOUT_MS = 5000;
/** Long enough for a worker to take the job and claim the review. */
const LOST_AFTER_MS = 60 * 1000;

/** Hands accepted reviews to the queue. PostgreSQL keeps each one until Redis has it (ADR 0008). */
@Injectable()
export class ReviewOutbox {
  private readonly logger = new Logger(ReviewOutbox.name);
  private isRedisDown = false;

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue(REVIEW_QUEUE) private readonly queue: Queue,
  ) {
    // Without a listener, a lost connection would stop the process.
    queue.on('error', () => this.reportRedis(false));
  }

  /** Queue the waiting reviews, oldest first. Stop at the first failure and leave the rest waiting. */
  async dispatch(now: Date): Promise<void> {
    const waiting = await this.prisma.outboxEntry.findMany({
      where: { dispatchedAt: null, dispatchAt: { lte: now }, review: { status: 'queued' } },
      orderBy: { dispatchAt: 'asc' },
      take: BATCH_SIZE,
      include: { review: { select: { attempts: true, requestId: true } } },
    });
    for (const { reviewId, dispatchAt, review } of waiting) {
      if (!(await this.enqueue(reviewId))) return;
      // A crash before this line queues the review again, which replaces its waiting job.
      await this.prisma.outboxEntry.updateMany({ where: { reviewId }, data: { dispatchedAt: now } });
      const step = { reviewId, attempt: review.attempts + 1, operation: 'dispatch', outcome: 'succeeded' } as const;
      await inContext({ requestId: review.requestId ?? undefined }, () =>
        recordStep(this.prisma, { ...step, startedAt: dispatchAt, finishedAt: new Date() }),
      );
    }
  }

  /** Queue the reviews again whose jobs Redis lost, for example because its data was deleted. */
  async restoreLost(now: Date): Promise<void> {
    const dispatched = await this.prisma.outboxEntry.findMany({
      where: {
        dispatchedAt: { lte: new Date(now.getTime() - LOST_AFTER_MS) },
        review: { status: 'queued' },
      },
      orderBy: { dispatchedAt: 'asc' },
      take: BATCH_SIZE,
    });
    for (const { reviewId, dispatchedAt } of dispatched) {
      const state = await withTimeout(this.queue.getJobState(reviewId));
      if (!['unknown', 'completed', 'failed'].includes(state)) continue;
      await this.prisma.outboxEntry.updateMany({ where: { reviewId, dispatchedAt }, data: { dispatchedAt: null } });
    }
  }

  private async enqueue(reviewId: string): Promise<boolean> {
    try {
      await withTimeout(this.queue.waitUntilReady());
      // BullMQ ignores an ID that it already has, so remove the finished job of an earlier attempt.
      await withTimeout(this.queue.remove(reviewId));
      // Send only the ID: Redis must not hold repository content.
      await withTimeout(this.queue.add('review', {}, { jobId: reviewId }));
    } catch {
      this.reportRedis(false);
      return false;
    }
    this.reportRedis(true);
    return true;
  }

  /** Log only changes, because the connection fails again every few seconds during an outage. */
  private reportRedis(isUp: boolean): void {
    if (isUp !== this.isRedisDown) return;
    this.isRedisDown = !isUp;
    if (isUp) this.logger.log('Redis is available again.');
    else this.logger.warn('Redis is unavailable. Accepted reviews wait in PostgreSQL.');
  }
}

async function withTimeout<T>(work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Redis did not answer in time.')), TIMEOUT_MS);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
