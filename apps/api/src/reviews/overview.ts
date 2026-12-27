import { Injectable } from '@nestjs/common';
import { Prisma, PrismaService } from '@slopslap/backend';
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
    const [outcomes, defects] = await Promise.all([
      this.countOutcomes(repositoryIds),
      this.reports.findActiveDefects(repositoryIds),
    ]);
    const { firstCompleted, firstEnded, averageMs, ...reviews } = outcomes;
    const countSeverity = (severity: string) => defects.filter((defect) => defect.severity === severity).length;
    return {
      reviews,
      /** Null if no review can be measured, which is not the same as zero. */
      completionRate: firstEnded > 0 ? firstCompleted / firstEnded : null,
      averageDurationMs: averageMs,
      activeDefects: Object.fromEntries(SEVERITIES.map((severity) => [severity, countSeverity(severity)])),
      /** Nobody can rate findings yet (FR-FEEDBACK-001). */
      acceptanceRate: null,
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
}
