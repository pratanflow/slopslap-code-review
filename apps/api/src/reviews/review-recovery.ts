import { Injectable } from '@nestjs/common';
import { PrismaService, retryOrFail } from '@slopslap/backend';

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
    await Promise.all(abandoned.map((review) => retryOrFail(this.prisma, review, 0)));
  }
}
