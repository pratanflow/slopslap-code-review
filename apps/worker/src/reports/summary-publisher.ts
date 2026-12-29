import { Inject, Injectable } from '@nestjs/common';
import {
  type Attempt,
  CONFIG,
  type Finding,
  GitHubApp,
  groupFindings,
  heldBy,
  type Prisma,
  PrismaService,
} from '@slopslap/backend';
import type { WorkerConfig } from '../config/config.js';
import { advisoryCandidate, defectCandidate } from '../pipeline/candidate-prompt.js';
import type { Evidence } from '../pipeline/line-range.js';
import { type Coverage, readCoverage } from '../reviews/coverage.js';
import { RECORDING_RESULT } from './describe-recording.js';
import { type ReportFindings, renderSummary, SUMMARY_MARKER } from './summary.js';

const WITH_FINDINGS = {
  pullRequest: { include: { repository: true } },
  bundles: {
    orderBy: { createdAt: 'asc' },
    include: { findings: { orderBy: { position: 'asc' }, include: { dismissal: true, recording: RECORDING_RESULT } } },
  },
} satisfies Prisma.ReviewInclude;
type ReviewWithFindings = Prisma.ReviewGetPayload<{ include: typeof WITH_FINDINGS }>;

/** Keeps one comment per pull request that shows the result of its latest review (FR-REPORT-001). */
@Injectable()
export class SummaryPublisher {
  constructor(
    private readonly prisma: PrismaService,
    private readonly github: GitHubApp,
    @Inject(CONFIG) private readonly config: WorkerConfig,
  ) {}

  /**
   * Publish the saved findings of a review. The caller has just checked that the pull request still needs them.
   * Return false if the review was cancelled or given to another worker.
   */
  async publish(attempt: Attempt, coverage: Coverage): Promise<boolean> {
    const review = await this.prisma.review.findFirst({
      where: heldBy(attempt),
      include: WITH_FINDINGS,
    });
    if (!review) return false;

    const { repository, ...pullRequest } = review.pullRequest;
    const body = this.render(review, coverage);

    const { summaryCommentId: savedId, number } = pullRequest;
    if (savedId && (await this.github.updateComment(repository, savedId, body))) return true;
    // Nothing is saved if a worker stopped right after it wrote the comment, so look on GitHub before writing another.
    const foundId = await this.github.findComment(repository, number, SUMMARY_MARKER);
    const isUpdated = foundId !== null && (await this.github.updateComment(repository, foundId, body));
    const summaryCommentId = isUpdated ? foundId : await this.github.createComment(repository, number, body);
    await this.prisma.pullRequest.updateMany({ where: { id: pullRequest.id }, data: { summaryCommentId } });
    return true;
  }

  /**
   * Write the published summary of a pull request again, because a dismissal changed its counts. Never add a comment:
   * if someone deleted the summary, only the next review replaces it. Return false if it must be done again later.
   */
  async refresh(pullRequestId: string): Promise<boolean> {
    let written: string | undefined;
    // Read again after each write. Otherwise the slower of two workers could leave an outdated summary behind.
    while (true) {
      const review = await this.prisma.review.findFirst({
        where: {
          pullRequestId,
          OR: [{ publishedAt: { not: null } }, { analyzedAt: { not: null }, status: { in: ['queued', 'running'] } }],
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        include: WITH_FINDINGS,
      });
      const coverage = review && readCoverage(review);
      if (!coverage) return true;
      // A newer review is writing its own summary now.
      if (!review.publishedAt) return false;
      const { repository, summaryCommentId } = review.pullRequest;
      const body = this.render(review, coverage);
      if (!summaryCommentId || body === written) return true;
      if (!(await this.github.updateComment(repository, summaryCommentId, body))) return true;
      written = body;
    }
  }

  private render({ id, headSha, pullRequest: { repository }, bundles }: ReviewWithFindings, coverage: Coverage): string {
    return renderSummary({
      ...selectFindings(bundles.flatMap(({ findings }) => findings)),
      repositoryUrl: `https://github.com/${repository.owner}/${repository.name}`,
      dashboardUrl: `${this.config.webUrl}/repositories/${repository.id}/reviews/${id}`,
      headSha,
      coverage,
    });
  }
}

function selectFindings(findings: ReviewWithFindings['bundles'][number]['findings']): ReportFindings {
  const { defects, advisories, unresolved } = groupFindings(findings);
  const read = ({ evidence }: Finding) => (evidence ?? []) as unknown as Evidence[];
  return {
    defects: defects.map((finding) => ({
      candidate: defectCandidate.parse(finding.candidate),
      evidence: read(finding),
      recording: finding.recording,
    })),
    advisories: advisories.map((finding) => ({
      candidate: advisoryCandidate.parse(finding.candidate),
      evidence: read(finding),
    })),
    unresolved: unresolved.map((finding) => ({
      candidate: (finding.kind === 'defect' ? defectCandidate : advisoryCandidate).parse(finding.candidate),
      evidence: read(finding),
      question: finding.question,
    })),
  };
}
