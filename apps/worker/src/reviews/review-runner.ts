import { Inject, Injectable } from '@nestjs/common';
import {
  type CategorizedError,
  CONFIG,
  MAX_ATTEMPTS,
  PrismaService,
  type Review,
} from '@slopslap/backend';
import type { WorkerConfig } from '../config/config.js';
import type { ReviewInput } from '../context/review-input.js';
import { connectAi, readAi } from '../inference/connect-ai.js';
import type { TransientInferenceError } from '../inference/inference-client.js';
import { recordDefects } from '../recordings/record-defects.js';
import { Recorder } from '../recordings/recorder.js';
import { carryDismissals } from './carry-dismissals.js';
import type { Coverage } from './coverage.js';
import { joinDuplicates, reviewChange } from './review-change.js';
import { ReviewCheckpoints } from './review-checkpoints.js';

/** A failure that may pass by itself, such as a timeout. Any other error fails the review at once. */
export class TransientReviewError extends Error implements CategorizedError {
  readonly category = 'inferenceUnavailable';

  /** The provider can ask for a longer delay than usual. */
  constructor(readonly retryAfterMs = 0) {
    super('The review can continue later.');
  }
}

/** Performs the review itself, and saves its findings. */
@Injectable()
export class ReviewRunner {
  constructor(
    @Inject(CONFIG) private readonly config: WorkerConfig,
    private readonly prisma: PrismaService,
  ) {}

  /** The signal aborts when the review was cancelled or given to another worker. */
  async run(review: Review, input: ReviewInput, signal: AbortSignal): Promise<Coverage> {
    const ai = await readAi(this.config, this.prisma);
    const { checkModel } = this.config;
    const checkpoints = new ReviewCheckpoints(this.prisma, review, { model: ai.reviewModel, checkModel });
    if (review.recoversId) await checkpoints.reuse(review.recoversId, input);
    // A person who asks for a review wants a new one.
    if (review.trigger === 'event') await checkpoints.reuseUnchanged(input);
    const client = connectAi(ai);
    const work = [input, ai.reviewModel, client, checkpoints, signal] as const;
    retryIfUseful(review, await reviewChange(...work, checkModel));
    // Late, so that it also sees what people dismissed while the review ran.
    retryIfUseful(review, await carryDismissals(...work));
    retryIfUseful(review, await joinDuplicates(ai.reviewModel, client, checkpoints, signal));
    const { recorderImage } = this.config;
    // After the dismissals, because nobody needs to see those. It never fails the review.
    if (recorderImage) await recordDefects(input, ai.reviewModel, client, checkpoints, new Recorder(recorderImage), signal);
    return checkpoints.measure(input);
  }
}

/** Stop here if a retry can still help. The last attempt keeps what succeeded instead of failing the whole review. */
function retryIfUseful({ attempts }: Review, failures: TransientInferenceError[]): void {
  if (failures.length === 0 || attempts >= MAX_ATTEMPTS) return;
  throw new TransientReviewError(Math.max(...failures.map(({ retryAfterMs }) => retryAfterMs)));
}
