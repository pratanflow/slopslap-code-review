import { Injectable } from '@nestjs/common';
import { inContext, PrismaService, recordStep, retryOrFail, type Review } from '@slopslap/backend';

const BATCH_SIZE = 100;

/** Takes back reviews from workers that stopped (NFR-REL-007). */
@Injectable()
export class ReviewRecovery {
  constructor(private readonly prisma: PrismaService) {}

  async recover(now: Date): Promise<void> {
    const abandoned = await this.prisma.review.findMany({
      where: { status: 'running', leaseExpiresAt: { lte: now } },
      orderBy: { leaseExpiresAt: 'asc' },
      take: BATCH_SIZE,
    });
    await Promise.all(abandoned.map((review) => this.takeBack(review, now)));
  }

  private async takeBack(review: Review, now: Date): Promise<void> {
    // Another API process may have been faster. Only one of them records the end of the attempt.
    if (!(await retryOrFail(this.prisma, review, 0))) return;
    const { id: reviewId, attempts: attempt, requestId, startedAt } = review;
    const step = { reviewId, attempt, operation: 'attempt', outcome: 'failed', category: 'interrupted' } as const;
    await inContext({ requestId: requestId ?? undefined }, () =>
      recordStep(this.prisma, { ...step, startedAt: startedAt ?? now, finishedAt: now }),
    );
  }
}
