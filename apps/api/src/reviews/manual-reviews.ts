import { ConflictException, Injectable } from '@nestjs/common';
import { cancelReviews, GitHubApp, PrismaService, type Repository, type Review } from '@slopslap/backend';
import { ReviewSchedule, ScheduleConflictError } from './review-schedule.js';

/** How often to decide again when other changes to the same pull request get in between. */
const MAX_ATTEMPTS = 5;

export interface RequestedReview {
  review: Review;
  /** False if a review of this revision was already waiting or running. */
  isNew: boolean;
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
      const review = await tx.review.create({
        data: { pullRequestId: id, headSha, outboxEntry: { create: {} } },
      });
      return { review, isNew: true };
    });
  }
}
