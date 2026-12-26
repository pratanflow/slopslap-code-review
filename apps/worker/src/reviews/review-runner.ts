import { Injectable } from '@nestjs/common';
import type { Review } from '@slopslap/backend';
import type { ReviewInput } from '../context/review-input.js';

/** A failure that may pass by itself, such as a timeout. Any other error fails the review at once. */
export class TransientReviewError extends Error {}

/** Performs the review itself. */
export abstract class ReviewRunner {
  /** The signal aborts when the review was cancelled or given to another worker. */
  abstract run(review: Review, input: ReviewInput, signal: AbortSignal): Promise<void>;
}

/** Stands in for the review pipeline until M06. It ignores the code and finds nothing. */
@Injectable()
export class ScriptedReview extends ReviewRunner {
  async run(): Promise<void> {}
}
