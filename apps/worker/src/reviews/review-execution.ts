import { Injectable } from '@nestjs/common';
import { PrismaService, type Review } from '@slopslap/backend';
import { ReviewRunner } from './review-runner.js';

/** Runs an accepted review once, even if the queue delivers its job several times (ADR 0008). */
@Injectable()
export class ReviewExecution {
  constructor(
    private readonly prisma: PrismaService,
    private readonly runner: ReviewRunner,
  ) {}

  async execute(reviewId: string): Promise<void> {
    const review = await this.claim(reviewId);
    if (!review) return;
    await this.runner.run(review);
    await this.prisma.review.updateMany({
      where: { id: reviewId, status: 'running' },
      data: { status: 'completed', finishedAt: new Date() },
    });
  }

  /** Take the review, or return null if another worker has it or it no longer exists. */
  private async claim(id: string): Promise<Review | null> {
    // One statement checks and changes the status, so only one worker can succeed.
    const { count } = await this.prisma.review.updateMany({
      where: { id, status: 'queued' },
      data: { status: 'running', startedAt: new Date() },
    });
    return count === 0 ? null : this.prisma.review.findUnique({ where: { id } });
  }
}
