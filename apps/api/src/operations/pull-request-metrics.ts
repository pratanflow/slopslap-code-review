import { Injectable } from '@nestjs/common';
import { type Prisma, PrismaService } from '@slopslap/backend';
import { IN_REPORT } from '../reviews/published.js';

const MAX_PULL_REQUESTS = 50;

const REVIEWS = {
  id: true,
  headSha: true,
  status: true,
  trigger: true,
  recoversId: true,
  createdAt: true,
  bundles: {
    select: { contextHash: true, findings: { where: IN_REPORT, select: { kind: true, candidate: true } } },
  },
} satisfies Prisma.ReviewSelect;

type MeasuredReview = Prisma.ReviewGetPayload<{ select: typeof REVIEWS }>;

/** Adds up the reviews of each pull request (FR-EVAL-001). Operators do not learn which pull request it is. */
@Injectable()
export class PullRequestMetrics {
  constructor(private readonly prisma: PrismaService) {}

  /** Measure the pull requests with a review since this time, the last one first. The numbers cover all of their reviews. */
  async list(since: Date) {
    const recent = await this.prisma.review.groupBy({
      by: ['pullRequestId'],
      where: { createdAt: { gte: since } },
      _max: { createdAt: true },
      orderBy: { _max: { createdAt: 'desc' } },
      take: MAX_PULL_REQUESTS,
    });
    return Promise.all(recent.map(({ pullRequestId }) => this.measure(pullRequestId)));
  }

  private async measure(pullRequestId: string) {
    const [reviews, usage, incomplete] = await Promise.all([
      this.prisma.review.findMany({ where: { pullRequestId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: REVIEWS }),
      this.prisma.inferenceUsage.aggregate({
        where: { review: { pullRequestId } },
        _count: true,
        _sum: { inputTokens: true, outputTokens: true, cost: true },
      }),
      this.prisma.inferenceUsage.count({
        where: { review: { pullRequestId }, OR: [{ inputTokens: null }, { outputTokens: null }, { cost: null }] },
      }),
    ]);
    const count = (matches: (review: MeasuredReview) => boolean) => reviews.filter(matches).length;
    return {
      id: pullRequestId,
      lastReviewAt: reviews.at(-1)?.createdAt ?? null,
      reviews: {
        completed: count(({ status }) => status === 'completed'),
        partial: count(({ status }) => status === 'partial'),
        failed: count(({ status }) => status === 'failed'),
        cancelled: count(({ status }) => status === 'cancelled'),
        active: count(({ status }) => status === 'queued' || status === 'running'),
      },
      manual: count(({ trigger, recoversId }) => trigger === 'manual' && recoversId === null),
      recoveries: count(({ recoversId }) => recoversId !== null),
      duplicates: countDuplicates(reviews),
      repeatedFindings: countRepeated(reviews),
      requests: usage._count,
      inputTokens: usage._sum.inputTokens ?? 0,
      outputTokens: usage._sum.outputTokens ?? 0,
      cost: usage._sum.cost?.toNumber() ?? 0,
      /** Some requests did not report their tokens or their charge. */
      isIncomplete: incomplete > 0,
    };
  }
}

/** Count the reviews that an event started although the revision already had one. A person may ask again. */
function countDuplicates(reviews: MeasuredReview[]): number {
  const seen = new Set<string>();
  let duplicates = 0;
  for (const { headSha, status, trigger } of reviews) {
    if (trigger === 'event' && seen.has(headSha)) duplicates++;
    // A cancelled review leaves its revision without a result, so another one is needed.
    if (status !== 'cancelled') seen.add(headSha);
  }
  return duplicates;
}

/**
 * Count the findings that an earlier review already reported: the same kind and category in the same file, while the
 * code that they depend on is the same. If that code changed, the finding counts as new, so the number can be too low.
 */
function countRepeated(reviews: MeasuredReview[]): number {
  const seen = new Set<string>();
  let repeated = 0;
  for (const { recoversId, bundles } of reviews) {
    // A recovery shows the findings of its original again.
    if (recoversId !== null) continue;
    const keys = bundles
      .filter(({ contextHash }) => contextHash !== null)
      .flatMap(({ contextHash, findings }) =>
        findings.map(({ kind, candidate }) => {
          const { location, category } = candidate as unknown as { location: { path: string }; category: string };
          return JSON.stringify([contextHash, kind, category, location.path]);
        }),
      );
    repeated += keys.filter((key) => seen.has(key)).length;
    for (const key of keys) seen.add(key);
  }
  return repeated;
}
