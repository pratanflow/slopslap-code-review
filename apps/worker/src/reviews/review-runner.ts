import { Inject, Injectable } from '@nestjs/common';
import { CONFIG, MAX_ATTEMPTS, PrismaService, type Review } from '@slopslap/backend';
import type { WorkerConfig } from '../config/config.js';
import type { ReviewInput } from '../context/review-input.js';
import { InferenceClient } from '../inference/inference-client.js';
import type { Coverage } from './coverage.js';
import { reviewChange } from './review-change.js';
import { ReviewCheckpoints } from './review-checkpoints.js';

/** A failure that may pass by itself, such as a timeout. Any other error fails the review at once. */
export class TransientReviewError extends Error {
  /** The provider can ask for a longer delay than usual. */
  constructor(readonly retryAfterMs = 0) {
    super('The review can continue later.');
  }
}

/** Performs the review itself, and saves its findings. */
@Injectable()
export class ReviewRunner {
  private readonly client: InferenceClient;

  constructor(
    @Inject(CONFIG) private readonly config: WorkerConfig,
    private readonly prisma: PrismaService,
  ) {
    this.client = new InferenceClient(config.openRouterApiKey);
  }

  /** The signal aborts when the review was cancelled or given to another worker. */
  async run(review: Review, input: ReviewInput, signal: AbortSignal): Promise<Coverage> {
    const checkpoints = new ReviewCheckpoints(this.prisma, review);
    if (review.recoversId) await checkpoints.reuse(review.recoversId, input);
    const failures = await reviewChange(input, this.config.reviewModel, this.client, checkpoints, signal);
    // The last attempt keeps what succeeded instead of failing the whole review.
    if (failures.length > 0 && review.attempts < MAX_ATTEMPTS) {
      throw new TransientReviewError(Math.max(...failures.map(({ retryAfterMs }) => retryAfterMs)));
    }
    return checkpoints.measure(input);
  }
}
