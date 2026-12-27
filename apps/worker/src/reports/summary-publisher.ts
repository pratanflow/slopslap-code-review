import { Injectable } from '@nestjs/common';
import { type Attempt, type Finding, GitHubApp, heldBy, PrismaService } from '@slopslap/backend';
import { advisoryCandidate, defectCandidate } from '../pipeline/candidate-prompt.js';
import type { Evidence } from '../pipeline/line-range.js';
import type { Coverage } from '../reviews/coverage.js';
import { type ReportFindings, renderSummary, SUMMARY_MARKER } from './summary.js';

/** Keeps one comment per pull request that shows the result of its latest review (FR-REPORT-001). */
@Injectable()
export class SummaryPublisher {
  constructor(
    private readonly prisma: PrismaService,
    private readonly github: GitHubApp,
  ) {}

  /**
   * Publish the saved findings of a review. The caller has just checked that the pull request still needs them.
   * Return false if the review was cancelled or given to another worker.
   */
  async publish(attempt: Attempt, coverage: Coverage): Promise<boolean> {
    const review = await this.prisma.review.findFirst({
      where: heldBy(attempt),
      include: {
        pullRequest: { include: { repository: true } },
        bundles: {
          orderBy: { createdAt: 'asc' },
          include: { findings: { orderBy: { position: 'asc' } } },
        },
      },
    });
    if (!review) return false;

    const { repository, ...pullRequest } = review.pullRequest;
    const body = renderSummary({
      ...selectFindings(review.bundles.flatMap(({ findings }) => findings)),
      repositoryUrl: `https://github.com/${repository.owner}/${repository.name}`,
      headSha: review.headSha,
      coverage,
    });

    const { summaryCommentId: savedId, number } = pullRequest;
    if (savedId && (await this.github.updateComment(repository, savedId, body))) return true;
    // Nothing is saved if a worker stopped right after it wrote the comment, so look on GitHub before writing another.
    const foundId = await this.github.findComment(repository, number, SUMMARY_MARKER);
    const isUpdated = foundId !== null && (await this.github.updateComment(repository, foundId, body));
    const summaryCommentId = isUpdated ? foundId : await this.github.createComment(repository, number, body);
    await this.prisma.pullRequest.updateMany({ where: { id: pullRequest.id }, data: { summaryCommentId } });
    return true;
  }
}

/** Leave out refuted claims, and claims whose checks did not finish. The coverage discloses the latter. */
function selectFindings(findings: Finding[]): ReportFindings {
  const read = ({ evidence }: Finding) => (evidence ?? []) as unknown as Evidence[];
  const valid = findings.filter(({ outcome }) => outcome === 'valid');
  return {
    defects: valid
      .filter(({ kind }) => kind === 'defect')
      .map((finding) => ({ candidate: defectCandidate.parse(finding.candidate), evidence: read(finding) })),
    advisories: valid
      .filter(({ kind }) => kind === 'advisory')
      .map((finding) => ({ candidate: advisoryCandidate.parse(finding.candidate), evidence: read(finding) })),
    unresolved: findings
      .filter(({ outcome }) => outcome === 'unresolved')
      .map((finding) => ({
        candidate: (finding.kind === 'defect' ? defectCandidate : advisoryCandidate).parse(finding.candidate),
        evidence: read(finding),
        question: finding.question,
      })),
  };
}
