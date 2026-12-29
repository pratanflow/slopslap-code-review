import { Injectable } from '@nestjs/common';
import { Prisma, PrismaService, type RatingVerdict } from '@slopslap/backend';
import { IN_REPORT, WITH_REPORT } from './published.js';
import { Reports } from './reports.js';

const SEVERITIES = ['critical', 'high', 'medium', 'low'] as const;

interface Outcomes {
  completed: number;
  partial: number;
  failed: number;
  cancelled: number;
  /** Without recoveries, which must not improve the completion rate (NFR-REL-005). */
  firstCompleted: number;
  firstEnded: number;
  averageMs: number | null;
}

/** Counts findings, except for the last three, which count ratings (FR-EVAL-002). */
interface Feedback {
  published: number;
  /** With at least one rating. */
  rated: number;
  accepted: number;
  rejected: number;
  /** Rated as correct by some users and as incorrect by others. */
  disputed: number;
  correct: number;
  incorrect: number;
  unsure: number;
}

interface Usage {
  repositoryId: string;
  inputTokens: number;
  outputTokens: number;
  isIncomplete: boolean;
}

/** Summarizes reviews across repositories. The caller has checked access to each of them. */
@Injectable()
export class Overview {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reports: Reports,
  ) {}

  async summarize(repositoryIds: string[]) {
    const [outcomes, defects, feedback, { recent, latest }] = await Promise.all([
      this.countOutcomes(repositoryIds),
      this.reports.findActiveDefects(repositoryIds),
      this.countFeedback(repositoryIds),
      this.reports.findNewest(repositoryIds),
    ]);
    const decided = feedback.accepted + feedback.rejected;
    const { firstCompleted, firstEnded, averageMs, ...reviews } = outcomes;
    const countSeverities = (counted: typeof defects) =>
      Object.fromEntries(SEVERITIES.map((severity) => [severity, counted.filter((defect) => defect.severity === severity).length]));
    return {
      reviews,
      /** Null if no review can be measured, which is not the same as zero. */
      completionRate: firstEnded > 0 ? firstCompleted / firstEnded : null,
      averageDurationMs: averageMs,
      activeDefects: countSeverities(defects),
      /** Only findings on which the ratings agree. Ratings are opinions, not proof. */
      acceptanceRate: decided > 0 ? feedback.accepted / decided : null,
      feedback,
      recentReviews: recent,
      /** What the user finds behind each repository. */
      states: new Map(
        repositoryIds.map((id) => [
          id,
          {
            activeDefects: countSeverities(defects.filter(({ repositoryId }) => repositoryId === id)),
            latestReview: latest.find(({ repositoryId }) => repositoryId === id) ?? null,
          },
        ]),
      ),
    };
  }

  /** Count the tokens of all reviews, including failed ones. Only administrators may see them. */
  async countTokens(repositoryIds: string[]): Promise<Map<string, Omit<Usage, 'repositoryId'>>> {
    if (repositoryIds.length === 0) return new Map();
    const rows = await this.prisma.$queryRaw<Usage[]>`
      SELECT p."repositoryId",
        coalesce(sum(u."inputTokens"), 0)::float8 AS "inputTokens",
        coalesce(sum(u."outputTokens"), 0)::float8 AS "outputTokens",
        bool_or(u."inputTokens" IS NULL OR u."outputTokens" IS NULL) AS "isIncomplete"
      FROM "InferenceUsage" u
      JOIN "Review" r ON r.id = u."reviewId"
      JOIN "PullRequest" p ON p.id = r."pullRequestId"
      WHERE p."repositoryId" IN (${Prisma.join(repositoryIds)})
      GROUP BY p."repositoryId"`;
    return new Map(rows.map(({ repositoryId, ...usage }) => [repositoryId, usage]));
  }

  private async countOutcomes(repositoryIds: string[]): Promise<Outcomes> {
    // An empty list is not valid in SQL. No repository has an empty ID.
    const ids = Prisma.join(repositoryIds.length > 0 ? repositoryIds : ['']);
    const [outcomes] = await this.prisma.$queryRaw<[Outcomes]>`
      SELECT
        count(*) FILTER (WHERE r.status = 'completed')::int AS completed,
        count(*) FILTER (WHERE r.status = 'partial')::int AS partial,
        count(*) FILTER (WHERE r.status = 'failed')::int AS failed,
        count(*) FILTER (WHERE r.status = 'cancelled')::int AS cancelled,
        count(*) FILTER (WHERE r.status = 'completed' AND r."recoversId" IS NULL)::int AS "firstCompleted",
        count(*) FILTER (WHERE r.status IN ('completed', 'partial', 'failed') AND r."recoversId" IS NULL)::int
          AS "firstEnded",
        (avg(extract(epoch FROM r."finishedAt" - r."createdAt")) FILTER (WHERE r.status = 'completed') * 1000)::float8
          AS "averageMs"
      FROM "Review" r
      JOIN "PullRequest" p ON p.id = r."pullRequestId"
      WHERE p."repositoryId" IN (${ids})`;
    return outcomes;
  }

  private async countFeedback(repositoryIds: string[]): Promise<Feedback> {
    const published = await this.prisma.finding.count({ where: this.isPublished(repositoryIds) });
    const ratings = await this.prisma.findingRating.findMany({
      where: { verdict: { not: null }, finding: this.isPublished(repositoryIds) },
      select: { findingId: true, verdict: true },
    });
    const count = (verdict: RatingVerdict) => ratings.filter((rating) => rating.verdict === verdict).length;
    const having = (verdict: RatingVerdict) =>
      new Set(ratings.filter((rating) => rating.verdict === verdict).map(({ findingId }) => findingId));
    const correct = having('correct');
    const incorrect = having('incorrect');
    const disputed = [...correct].filter((id) => incorrect.has(id)).length;
    return {
      published,
      rated: new Set(ratings.map(({ findingId }) => findingId)).size,
      accepted: correct.size - disputed,
      rejected: incorrect.size - disputed,
      disputed,
      correct: count('correct'),
      incorrect: count('incorrect'),
      unsure: count('unsure'),
    };
  }

  /** Every finding in a report counts once. A recovery shows the findings of its original again. */
  private isPublished(repositoryIds: string[]) {
    return {
      ...IN_REPORT,
      bundle: {
        review: {
          ...WITH_REPORT,
          recoveries: { none: WITH_REPORT },
          pullRequest: { repositoryId: { in: repositoryIds } },
        },
      },
    } satisfies Prisma.FindingWhereInput;
  }
}
