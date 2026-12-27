import { Injectable } from '@nestjs/common';
import {
  cancelReviews,
  GitHubApp,
  GitHubUnavailableError,
  inContext,
  PrismaService,
  type PullRequest,
  recordStep,
  type Repository,
} from '@slopslap/backend';
import { decideSchedule } from './decide-schedule.js';
import { ReviewSchedule, ScheduleConflictError } from './review-schedule.js';

/** How many pull requests to check with GitHub at once. */
const BATCH_SIZE = 20;
/** How long to wait before asking again when GitHub cannot confirm a pull request. */
const UNCONFIRMED_DELAY_MS = 30 * 1000;

/** Requests the reviews whose time has come (FR-PR-001, FR-PR-002). */
@Injectable()
export class DueReviews {
  constructor(
    private readonly prisma: PrismaService,
    private readonly github: GitHubApp,
    private readonly schedule: ReviewSchedule,
  ) {}

  async request(now: Date): Promise<void> {
    // Disconnecting a repository cancels its reviews (FR-PR-003).
    await this.prisma.pullRequest.updateMany({
      where: { reviewDueAt: { not: null }, repository: { disconnectedAt: { not: null } } },
      data: { scheduledSha: null, reviewDueAt: null, version: { increment: 1 } },
    });
    await cancelReviews(this.prisma, { pullRequest: { repository: { disconnectedAt: { not: null } } } });

    const due = await this.prisma.pullRequest.findMany({
      where: { reviewDueAt: { lte: now } },
      orderBy: { reviewDueAt: 'asc' },
      take: BATCH_SIZE,
      include: { repository: true },
    });
    await Promise.all(due.map((pullRequest) => this.requestOne(pullRequest, now)));
  }

  private async requestOne(
    pullRequest: PullRequest & { repository: Repository },
    now: Date,
  ): Promise<void> {
    try {
      // The pull request may have changed without an event reaching Slopslap, so check it again.
      const current = await this.github.readPullRequest(pullRequest.repository, pullRequest.number);
      const decision = decideSchedule(pullRequest.scheduledSha, current, 'push', now);
      if (decision.action === 'keep') await this.accept(pullRequest, current.headSha);
      else await this.prisma.$transaction((tx) => this.schedule.apply(tx, { pullRequest, decision }));
    } catch (error) {
      if (error instanceof GitHubUnavailableError) await this.postpone(pullRequest, now);
      // An event changed the pull request during the check. Its new deadline applies.
      else if (!(error instanceof ScheduleConflictError)) throw error;
    }
  }

  /** Create the review and its outbox entry together, so a crash cannot keep one without the other. */
  private async accept({ id, version, requestId, triggeredAt }: PullRequest, headSha: string): Promise<void> {
    const review = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.pullRequest.updateMany({
        where: { id, version },
        data: { reviewDueAt: null, version: { increment: 1 } },
      });
      // Another API process accepted it, or an event changed it.
      if (count === 0) return;
      return tx.review.create({
        data: { pullRequestId: id, headSha, requestId, trigger: 'event', outboxEntry: { create: {} } },
      });
    });
    if (!review || !triggeredAt) return;
    const step = { reviewId: review.id, attempt: 0, operation: 'debounce', outcome: 'succeeded' } as const;
    await inContext({ requestId: requestId ?? undefined }, () =>
      recordStep(this.prisma, { ...step, startedAt: triggeredAt, finishedAt: review.createdAt }),
    );
  }

  /** Move the pull request back in line, so it cannot hold up the others. */
  private async postpone({ id, version }: PullRequest, now: Date): Promise<void> {
    await this.prisma.pullRequest.updateMany({
      where: { id, version },
      data: { reviewDueAt: new Date(now.getTime() + UNCONFIRMED_DELAY_MS), version: { increment: 1 } },
    });
  }
}
