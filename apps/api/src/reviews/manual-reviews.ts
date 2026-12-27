import { ConflictException, Injectable } from '@nestjs/common';
import { cancelReviews, currentContext, GitHubApp, PrismaService, type Repository, type Review } from '@slopslap/backend';
import { ReviewSchedule, ScheduleConflictError } from './review-schedule.js';

/** How often to decide again when other changes to the same pull request get in between. */
const MAX_ATTEMPTS = 5;

export interface RequestedReview {
  review: Review;
  /** False if a review of this revision was already waiting or running. */
  isNew: boolean;
}

/** Whether a new review can continue this one instead of starting again (NFR-REL-002). */
function isRecoverable({ status, gaps }: Review): boolean {
  // A failed review may have saved results before it stopped. If not, the new one reviews everything.
  if (status === 'failed') return true;
  // Other gaps, such as a diff that is too large, would remain. Then only a full review can help.
  const hasFailed = (gap: unknown) => (gap as { reason?: string } | null)?.reason === 'review-failed';
  return status === 'partial' && Array.isArray(gaps) && gaps.some(hasFailed);
}

/** Starts a review because a user asked for it (FR-PR-004). */
@Injectable()
export class ManualReviews {
  constructor(
    private readonly prisma: PrismaService,
    private readonly github: GitHubApp,
    private readonly schedule: ReviewSchedule,
  ) {}

  /** Request a review of the current revision, or return the one that is already active. */
  async request(repository: Repository, number: number): Promise<RequestedReview> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.tryRequest(repository, number);
      } catch (error) {
        if (!(error instanceof ScheduleConflictError) || attempt === MAX_ATTEMPTS) throw error;
      }
    }
  }

  private async tryRequest(repository: Repository, number: number): Promise<RequestedReview> {
    // Read the row before asking GitHub. If the row changes in between, the answer may be outdated.
    const known = await this.prisma.pullRequest.findUnique({
      where: { repositoryId_number: { repositoryId: repository.id, number } },
    });
    const { headSha, isEligible } = await this.github.readPullRequest(repository, number);
    if (!isEligible) throw new ConflictException('Only an open pull request that is not a draft can be reviewed.');

    // Slopslap learns of a pull request here if it was opened before the repository was connected.
    const { id, version, reviewDueAt } = known ?? (await this.schedule.findOrCreate(repository.id, number));

    return this.prisma.$transaction(async (tx) => {
      await cancelReviews(tx, { pullRequestId: id, headSha: { not: headSha } });
      const active = await tx.review.findFirst({
        where: { pullRequestId: id, headSha, status: { in: ['queued', 'running'] } },
      });
      if (active && !reviewDueAt) return { review: active, isNew: false };

      // Clear the timer, so it does not start a second review of this revision.
      const { count } = await tx.pullRequest.updateMany({
        where: { id, version },
        data: { scheduledSha: headSha, reviewDueAt: null, version: { increment: 1 } },
      });
      if (count === 0) throw new ScheduleConflictError();
      if (active) return { review: active, isNew: false };
      const last = await tx.review.findFirst({
        where: { pullRequestId: id, headSha, status: { not: 'cancelled' } },
        orderBy: { createdAt: 'desc' },
      });
      const recoversId = last && isRecoverable(last) ? last.id : null;
      const review = await tx.review.create({
        data: {
          pullRequestId: id,
          headSha,
          recoversId,
          trigger: 'manual',
          requestId: currentContext().requestId,
          outboxEntry: { create: {} },
        },
      });
      return { review, isNew: true };
    });
  }
}
