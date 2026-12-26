import { Injectable } from '@nestjs/common';
import {
  type Attempt,
  cancelReviews,
  type CurrentPullRequest,
  dispatchAgain,
  fail,
  GitHubApp,
  GitHubUnavailableError,
  heldBy,
  LEASE_MS,
  PrismaService,
  type PullRequest,
  type Repository,
  retryOrFail,
  type Review,
} from '@slopslap/backend';
import { type Change, describeChange } from '../context/change.js';
import { ReviewRunner, TransientReviewError } from './review-runner.js';

/** Also how soon a running review notices that it was cancelled. */
const HEARTBEAT_MS = 5 * 1000;
/** How long to wait before asking again when GitHub cannot confirm the pull request. */
const UNCONFIRMED_DELAY_MS = 30 * 1000;
const FIRST_RETRY_DELAY_MS = 10 * 1000;

type ReviewTarget = Review & { pullRequest: PullRequest & { repository: Repository } };

/** Runs an accepted review once, even if the queue delivers its job several times (ADR 0008). */
@Injectable()
export class ReviewExecution {
  constructor(
    private readonly prisma: PrismaService,
    private readonly github: GitHubApp,
    private readonly runner: ReviewRunner,
  ) {}

  async execute(reviewId: string): Promise<void> {
    const target = await this.prisma.review.findFirst({
      where: { id: reviewId, status: 'queued' },
      include: { pullRequest: { include: { repository: true } } },
    });
    if (!target) return;

    // Check before claiming, so a GitHub outage does not use up an attempt.
    const current = await this.checkTarget(target);
    if (current === 'unknown') return dispatchAgain(this.prisma, reviewId, UNCONFIRMED_DELAY_MS);
    if (current === 'obsolete') return this.drop(target);

    const review = await this.claim(reviewId);
    if (review) await this.run(review, () => this.readChange(target, current.baseSha));
  }

  /** Check that the pull request still needs this review (FR-PR-003). */
  private async checkTarget({ headSha, pullRequest }: ReviewTarget): Promise<CurrentPullRequest | 'obsolete' | 'unknown'> {
    const { repository, number } = pullRequest;
    if (repository.disconnectedAt) return 'obsolete';
    try {
      const current = await this.github.readPullRequest(repository, number);
      return current.isEligible && current.headSha === headSha ? current : 'obsolete';
    } catch (error) {
      if (error instanceof GitHubUnavailableError) return 'unknown';
      throw error;
    }
  }

  /** Read the change of the reviewed revision, even if a newer one was pushed in the meantime. */
  private async readChange({ headSha, pullRequest }: ReviewTarget, baseSha: string): Promise<Change> {
    const comparison = await this.github.compare(pullRequest.repository, baseSha, headSha);
    if (!comparison) throw new Error('The revision no longer exists.');
    return describeChange(comparison);
  }

  /** Cancel a waiting review, and have the API decide what the pull request needs now. */
  private async drop({ id, pullRequestId }: ReviewTarget): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      if ((await cancelReviews(tx, { id })) === 0) return;
      await tx.pullRequest.updateMany({
        where: { id: pullRequestId, reviewDueAt: null },
        data: { reviewDueAt: new Date(), version: { increment: 1 } },
      });
    });
  }

  /** Take the review, or return undefined if another worker has it or it was cancelled. */
  private async claim(id: string): Promise<Review | undefined> {
    // One statement checks and changes the status, so only one worker can succeed.
    const [review] = await this.prisma.review.updateManyAndReturn({
      where: { id, status: 'queued' },
      data: { status: 'running', attempts: { increment: 1 }, startedAt: new Date(), leaseExpiresAt: leaseEnd() },
    });
    return review;
  }

  private async run(review: Review, readChange: () => Promise<Change>): Promise<void> {
    const abort = new AbortController();
    const heartbeat = setInterval(() => void this.renew(review, abort), HEARTBEAT_MS);
    try {
      const change = await readChange();
      // The review may have been cancelled while GitHub answered.
      abort.signal.throwIfAborted();
      await this.runner.run(review, change, abort.signal);
    } catch (error) {
      // The review no longer belongs to this worker, so there is nothing to record.
      if (abort.signal.aborted) return;
      const isTransient = error instanceof TransientReviewError || error instanceof GitHubUnavailableError;
      if (isTransient) await retryOrFail(this.prisma, review, retryDelay(review));
      else await fail(this.prisma, review);
      throw error;
    } finally {
      clearInterval(heartbeat);
    }
    await this.prisma.review.updateMany({
      where: heldBy(review),
      data: { status: 'completed', leaseExpiresAt: null, finishedAt: new Date() },
    });
  }

  /** Show that this worker is alive, or stop the work if the review was taken away. */
  private async renew(review: Attempt, abort: AbortController): Promise<void> {
    try {
      const { count } = await this.prisma.review.updateMany({
        where: heldBy(review),
        data: { leaseExpiresAt: leaseEnd() },
      });
      if (count === 0) abort.abort();
    } catch {
      // The next heartbeat tries again. The lease outlasts several missed ones.
    }
  }
}

function leaseEnd(): Date {
  return new Date(Date.now() + LEASE_MS);
}

/** Wait longer after each attempt. The random part keeps failed reviews from all returning together. */
function retryDelay({ attempts }: Attempt): number {
  return FIRST_RETRY_DELAY_MS * 3 ** (attempts - 1) * (1 + Math.random() / 2);
}
