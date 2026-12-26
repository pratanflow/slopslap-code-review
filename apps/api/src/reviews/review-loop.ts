import { Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { DueReviews } from './due-reviews.js';
import { ReviewOutbox } from './review-outbox.js';

const INTERVAL_MS = 1000;

/** Requests due reviews and queues them, once a second. Several API processes can safely run it. */
@Injectable()
export class ReviewLoop implements OnApplicationShutdown {
  private readonly logger = new Logger(ReviewLoop.name);
  private timer: NodeJS.Timeout | undefined;
  private isStopped = false;

  constructor(
    private readonly dueReviews: DueReviews,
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
    // Separate steps: waiting reviews must reach the queue even if new ones cannot be requested.
    await this.attempt('request due reviews', () => this.dueReviews.request(new Date()));
    await this.attempt('queue reviews', () => this.outbox.dispatch());
    // Wait for the work to finish before the next run, so runs never overlap.
    if (!this.isStopped) this.timer = setTimeout(() => void this.run(), INTERVAL_MS);
  }

  private async attempt(name: string, step: () => Promise<void>): Promise<void> {
    try {
      await step();
    } catch {
      // The next run tries again. Leave out the error, which can contain connection details.
      this.logger.warn(`Could not ${name}.`);
    }
  }
}
