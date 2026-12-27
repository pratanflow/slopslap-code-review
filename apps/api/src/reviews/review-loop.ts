import { Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { describeError } from '@slopslap/backend';
import { DueReviews } from './due-reviews.js';
import { ReviewOutbox } from './review-outbox.js';
import { ReviewRecovery } from './review-recovery.js';

const INTERVAL_MS = 1000;
/** Checking every waiting job is slower, so do it less often. */
const RESTORE_INTERVAL_MS = 30 * 1000;

/** Requests, recovers, and queues reviews, once a second. Several API processes can safely run it. */
@Injectable()
export class ReviewLoop implements OnApplicationShutdown {
  private readonly logger = new Logger(ReviewLoop.name);
  private timer: NodeJS.Timeout | undefined;
  private isStopped = false;
  private restoredAt = 0;

  constructor(
    private readonly dueReviews: DueReviews,
    private readonly recovery: ReviewRecovery,
    private readonly outbox: ReviewOutbox,
  ) {}

  start(): void {
    void this.run();
  }

  onApplicationShutdown(): void {
    this.isStopped = true;
    clearTimeout(this.timer);
  }

  private async run(): Promise<void> {
    const now = new Date();
    // Separate steps: waiting reviews must reach the queue even if new ones cannot be requested.
    await this.attempt('request due reviews', () => this.dueReviews.request(now));
    await this.attempt('recover interrupted reviews', () => this.recovery.recover(now));
    if (now.getTime() - this.restoredAt >= RESTORE_INTERVAL_MS) {
      this.restoredAt = now.getTime();
      await this.attempt('check for lost jobs', () => this.outbox.restoreLost(now));
    }
    // Read the clock again, so reviews from the steps above are queued now.
    await this.attempt('queue reviews', () => this.outbox.dispatch(new Date()));
    // Wait for the work to finish before the next run, so runs never overlap.
    if (!this.isStopped) this.timer = setTimeout(() => void this.run(), INTERVAL_MS);
  }

  private async attempt(name: string, step: () => Promise<void>): Promise<void> {
    try {
      await step();
    } catch (error) {
      // The next run tries again.
      this.logger.warn({ operation: name, outcome: 'failed', ...describeError(error) });
    }
  }
}
