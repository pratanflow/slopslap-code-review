import { InjectQueue, OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, type OnModuleDestroy } from '@nestjs/common';
import { describeError, REVIEW_QUEUE } from '@slopslap/backend';
import type { Job, Queue } from 'bullmq';
import { ReviewExecution } from './review-execution.js';

/** How many reviews one worker process runs at the same time (NFR-SCALE-001). */
const CONCURRENCY = 5;

/** Takes review jobs from the queue. */
@Processor(REVIEW_QUEUE, { concurrency: CONCURRENCY })
export class ReviewProcessor extends WorkerHost implements OnModuleDestroy {
  private readonly logger = new Logger(ReviewProcessor.name);
  isRedisDown = false;

  constructor(
    private readonly execution: ReviewExecution,
    @InjectQueue(REVIEW_QUEUE) queue: Queue,
  ) {
    super();
    // NestJS starts the worker only for a registered queue, which opens its own connection.
    queue.on('error', () => this.onError());
  }

  async process({ id }: Job): Promise<void> {
    if (!id) return;
    try {
      await this.execution.execute(id);
    } catch (error) {
      this.logger.warn({ operation: 'review', outcome: 'failed', reviewId: id, ...describeError(error) });
      // BullMQ stores the error in Redis, so leave out the original, which can contain repository content.
      throw new Error('The review did not finish.');
    }
  }

  // NestJS closes the worker right after this and waits for Redis, which would block shutdown during an outage.
  async onModuleDestroy(): Promise<void> {
    if (this.isRedisDown) await this.worker.close(true);
  }

  // Without a listener, a lost connection would stop the process. BullMQ reconnects by itself.
  @OnWorkerEvent('error')
  onError(): void {
    if (this.isRedisDown) return;
    this.isRedisDown = true;
    this.logger.warn('The review queue is unavailable. Trying again.');
  }

  @OnWorkerEvent('ready')
  onReady(): void {
    this.isRedisDown = false;
    this.logger.log('Waiting for reviews.');
  }
}
