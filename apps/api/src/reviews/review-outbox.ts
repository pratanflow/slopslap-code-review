import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { PrismaService } from '../database/prisma.service.js';

export const REVIEW_QUEUE = 'reviews';

const BATCH_SIZE = 100;
const TIMEOUT_MS = 5000;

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
  async dispatch(): Promise<void> {
    const waiting = await this.prisma.outboxEntry.findMany({
      where: { dispatchedAt: null },
      orderBy: { createdAt: 'asc' },
      take: BATCH_SIZE,
    });
    for (const { reviewId } of waiting) {
      if (!(await this.enqueue(reviewId))) return;
      // A crash before this line queues the review again. BullMQ ignores an ID that it already has.
      await this.prisma.outboxEntry.updateMany({ where: { reviewId }, data: { dispatchedAt: new Date() } });
    }
  }

  private async enqueue(reviewId: string): Promise<boolean> {
    try {
      await withTimeout(this.queue.waitUntilReady());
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
