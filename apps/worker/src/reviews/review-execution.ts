import { Injectable, Logger } from '@nestjs/common';
import {
  type Attempt,
  cancelReviews,
  type CurrentPullRequest,
  dispatchAgain,
  fail,
  GitHubApp,
  GitHubUnavailableError,
  heldBy,
  leaseEnd,
  MAX_ATTEMPTS,
  PrismaService,
  type PullRequest,
  type Repository,
  retryOrFail,
  type Review,
} from '@slopslap/backend';
import type { ReviewInput } from '../context/review-input.js';
import { ReviewInputReader } from '../context/review-input-reader.js';
import { InlinePublisher } from '../reports/inline-publisher.js';
import { SummaryPublisher } from '../reports/summary-publisher.js';
import type { Coverage } from './coverage.js';
import { storable } from './review-checkpoints.js';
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
  private readonly logger = new Logger(ReviewExecution.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly github: GitHubApp,
    private readonly inputs: ReviewInputReader,
    private readonly runner: ReviewRunner,
    private readonly summaries: SummaryPublisher,
    private readonly inlineComments: InlinePublisher,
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
    if (!review) return;
    const { repository } = target.pullRequest;
    await this.run(review, (signal) => this.inputs.read(repository, current.baseSha, review.headSha, signal));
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

  /** Cancel a review, and have the API decide what the pull request needs now. */
  private async drop({ id, attempts, pullRequestId }: ReviewTarget): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      if ((await cancelReviews(tx, { id, attempts })) === 0) return;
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

  private async run(
    review: Review,
    readInput: (signal: AbortSignal) => Promise<ReviewInput>,
  ): Promise<void> {
    const abort = new AbortController();
    let coverage: Coverage;
    let publishedAt: Date | null;
    const heartbeat = setInterval(() => void this.renew(review, abort), HEARTBEAT_MS);
    try {
      const input = await readInput(abort.signal);
      // The review may have been cancelled while GitHub answered.
      abort.signal.throwIfAborted();
      coverage = await this.runner.run(review, input, abort.signal);
      abort.signal.throwIfAborted();
      publishedAt = await this.publish(review, input, coverage, abort.signal);
    } catch (error) {
      // The review no longer belongs to this worker, so there is nothing to record.
      if (abort.signal.aborted) return;
      const isTransient = error instanceof TransientReviewError || error instanceof GitHubUnavailableError;
      if (isTransient) await retryOrFail(this.prisma, review, retryDelay(review, error));
      else await fail(this.prisma, review);
      throw error;
    } finally {
      clearInterval(heartbeat);
    }
    await this.prisma.review.updateMany({
      where: heldBy(review),
      data: { ...coverage, gaps: storable(coverage.gaps), publishedAt, leaseExpiresAt: null, finishedAt: new Date() },
    });
  }

  /**
   * Publish the result if the pull request still needs it, and return when the summary was written. If GitHub is
   * unavailable, a retry continues from the saved findings. The last attempt keeps the result in any case.
   */
  private async publish(
    review: Review,
    input: ReviewInput,
    coverage: Coverage,
    signal: AbortSignal,
  ): Promise<Date | null> {
    let publishedAt: Date | null = null;
    try {
      // The repository may have been disconnected, and the pull request changed, while the review ran.
      const target = await this.prisma.review.findFirst({
        where: heldBy(review),
        include: { pullRequest: { include: { repository: true } } },
      });
      if (!target) return null;
      const current = await this.checkTarget(target);
      if (current === 'unknown') throw new GitHubUnavailableError('The pull request could not be checked.');
      if (current === 'obsolete') {
        await this.drop(target);
        return null;
      }
      if (!(await this.summaries.publish(review, coverage))) return null;
      publishedAt = new Date();
      await this.inlineComments.publish(review, input, signal);
      return publishedAt;
    } catch (error) {
      if (!(error instanceof GitHubUnavailableError) || review.attempts < MAX_ATTEMPTS) throw error;
      this.logger.warn(`The result of review ${review.id} could not be fully published.`);
      return publishedAt;
    }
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

/** Wait longer after each attempt. The random part keeps failed reviews from all returning together. */
function retryDelay({ attempts }: Attempt, error: unknown): number {
  const delay = FIRST_RETRY_DELAY_MS * 3 ** (attempts - 1) * (1 + Math.random() / 2);
  return error instanceof TransientReviewError ? Math.max(delay, error.retryAfterMs) : delay;
}
