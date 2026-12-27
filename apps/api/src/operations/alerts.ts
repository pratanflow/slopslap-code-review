import { Injectable, Logger } from '@nestjs/common';
import { type Alert, LEASE_MS, type Prisma, PrismaService } from '@slopslap/backend';

/** An interrupted review must continue within this time (NFR-REL-007). */
export const RECOVERY_TARGET_MS = 300 * 1000;
/** How far back to look, so an outage of the API does not hide an event. */
export const LOOK_BACK_MS = 24 * 60 * 60 * 1000;

/** Finds what operators must hear about. Several API processes can safely run it at once. */
@Injectable()
export class Alerts {
  private readonly logger = new Logger(Alerts.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Save an alert for each new event, and return the new ones. */
  async find(now: Date): Promise<Alert[]> {
    const since = new Date(now.getTime() - LOOK_BACK_MS);
    const found = await Promise.all([this.findBlockedRoutes(since), this.findLate(since, now), this.findStuck(since, now)]);
    // The database ignores events that already have an alert.
    const data = found.flat().map((alert) => ({ ...alert, createdAt: now }));
    const alerts = await this.prisma.alert.createManyAndReturn({ data, skipDuplicates: true });
    for (const { kind, reviewId, attempt, operation, category } of alerts) {
      this.logger.error({ operation, outcome: 'failed', category, alert: kind, reviewId, attempt });
    }
    return alerts;
  }

  private async findBlockedRoutes(since: Date): Promise<Prisma.AlertCreateManyInput[]> {
    const events = await this.prisma.traceEvent.findMany({
      where: { category: 'unroutable', finishedAt: { gte: since } },
      // The step ends before its attempt, so the alert names the step.
      orderBy: { finishedAt: 'asc' },
    });
    return events.map(({ reviewId, attempt, operation, finishedAt }) => ({
      kind: 'blockedRoute',
      reviewId,
      attempt,
      operation,
      category: 'unroutable',
      occurredAt: finishedAt,
    }));
  }

  /** Reviews that continued or ended too late, or that still wait. Preparing them to continue does not count. */
  private async findLate(since: Date, now: Date): Promise<Prisma.AlertCreateManyInput[]> {
    const lost = await this.prisma.traceEvent.findMany({
      where: {
        operation: 'attempt',
        category: 'interrupted',
        finishedAt: { gte: since, lt: new Date(now.getTime() - RECOVERY_TARGET_MS) },
      },
      include: {
        review: {
          select: {
            attempts: true,
            finishedAt: true,
            trace: { where: { operation: 'queue' }, select: { attempt: true, finishedAt: true } },
          },
        },
      },
    });
    return lost
      .filter(({ attempt, finishedAt, review }) => {
        const next = review.trace.find((step) => step.attempt === attempt + 1);
        // A later attempt took over, but nobody recorded when.
        if (!next && review.attempts !== attempt) return false;
        const resolvedAt = next?.finishedAt ?? review.finishedAt ?? now;
        return resolvedAt.getTime() - finishedAt.getTime() > RECOVERY_TARGET_MS;
      })
      .map(({ reviewId, attempt, finishedAt }) => describeLate(reviewId, attempt, finishedAt));
  }

  /** Reviews whose worker stopped, but that nobody took back. */
  private async findStuck(since: Date, now: Date): Promise<Prisma.AlertCreateManyInput[]> {
    // The worker last extended its claim one lease before the claim ended.
    const lostBefore = (time: number) => new Date(time + LEASE_MS);
    const reviews = await this.prisma.review.findMany({
      where: {
        status: 'running',
        leaseExpiresAt: { gte: lostBefore(since.getTime()), lt: lostBefore(now.getTime() - RECOVERY_TARGET_MS) },
      },
    });
    return reviews.map(({ id, attempts, leaseExpiresAt }) =>
      describeLate(id, attempts, new Date(leaseExpiresAt!.getTime() - LEASE_MS)),
    );
  }
}

function describeLate(reviewId: string, attempt: number, occurredAt: Date): Prisma.AlertCreateManyInput {
  return { kind: 'lateRecovery', reviewId, attempt, operation: 'attempt', category: 'interrupted', occurredAt };
}
