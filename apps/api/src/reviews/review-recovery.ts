import { Injectable } from '@nestjs/common';
import { inContext, LEASE_MS, PrismaService, recordStep, retryOrFail, type Review } from '@slopslap/backend';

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
    const { id: reviewId, attempts: attempt, requestId } = review;
    const startedAt = review.startedAt ?? now;
    // The last sign of the worker. The time until the review continues counts from here.
    const lostAt = (review.leaseExpiresAt ?? now).getTime() - LEASE_MS;
    const finishedAt = new Date(Math.max(lostAt, startedAt.getTime()));
    const step = { reviewId, attempt, operation: 'attempt', outcome: 'failed', category: 'interrupted' } as const;
    await inContext({ requestId: requestId ?? undefined }, () =>
      recordStep(this.prisma, { ...step, startedAt, finishedAt }),
    );
  }
}
