import { Injectable } from '@nestjs/common';
import type { Review } from '@slopslap/backend';

/** Performs the review itself. */
export abstract class ReviewRunner {
  abstract run(review: Review): Promise<void>;
}

/** Stands in for the review pipeline until M06. It reads no code and finds nothing. */
@Injectable()
export class ScriptedReview extends ReviewRunner {
  async run(): Promise<void> {}
}
