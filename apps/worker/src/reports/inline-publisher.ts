import { Injectable } from '@nestjs/common';
import { type Attempt, GitHubApp, heldBy, PrismaService } from '@slopslap/backend';
import type { ReviewInput } from '../context/review-input.js';
import { defectCandidate } from '../pipeline/candidate-prompt.js';
import type { Evidence } from '../pipeline/line-range.js';
import { RECORDING_RESULT } from './describe-recording.js';
import { matchComments, place, readDiffLines, renderInlineComment } from './inline-comment.js';

/** Comments on the lines of confirmed Critical and High defects (FR-REPORT-002). */
@Injectable()
export class InlinePublisher {
  constructor(
    private readonly prisma: PrismaService,
    private readonly github: GitHubApp,
  ) {}

  /**
   * Comment on each defect that has no comment yet and was not dismissed. The summary shows all of them, so one that the diff does not
   * show needs nothing more. The caller has just checked that the pull request still needs the review.
   */
  async publish(attempt: Attempt, { bundles }: Pick<ReviewInput, 'bundles'>, signal: AbortSignal): Promise<void> {
    const review = await this.prisma.review.findFirst({
      where: heldBy(attempt),
      include: {
        pullRequest: { include: { repository: true } },
        bundles: {
          orderBy: { createdAt: 'asc' },
          include: {
            findings: {
              where: { kind: 'defect', outcome: 'valid', duplicateOfId: null },
              orderBy: { position: 'asc' },
              include: { dismissal: true, recording: RECORDING_RESULT },
            },
          },
        },
      },
    });
    if (!review) return;

    const diff = readDiffLines(bundles.flatMap(({ files }) => files));
    const findings = review.bundles.flatMap((bundle) => bundle.findings);
    const defects = findings.flatMap(({ id, candidate: saved, evidence, inlineCommentId, dismissal, recording }) => {
      const candidate = defectCandidate.parse(saved);
      if (inlineCommentId || dismissal || !['critical', 'high'].includes(candidate.severity)) return [];
      const placed = place(candidate, (evidence ?? []) as unknown as Evidence[], diff);
      return placed ? [{ ...placed, id, recording }] : [];
    });
    if (defects.length === 0) return;

    const { number, repository } = review.pullRequest;
    const taken = new Set(findings.map(({ inlineCommentId }) => inlineCommentId));
    // Ask GitHub instead of the database, because the answer to an earlier write may have been lost (NFR-REL-006).
    const comments = await this.github.listInlineComments(repository, number);
    const matches = matchComments(defects, comments.filter(({ id }) => !taken.has(id)));
    for (const defect of defects) {
      signal.throwIfAborted();
      const { path } = defect.candidate.location;
      const body = renderInlineComment(
        defect,
        `https://github.com/${repository.owner}/${repository.name}`,
        review.headSha,
      );
      const inlineCommentId =
        matches.get(defect)?.id ??
        (await this.github.createInlineComment(repository, number, review.headSha, { path, lines: defect.lines, body }));
      if (inlineCommentId) await this.prisma.finding.updateMany({ where: { id: defect.id }, data: { inlineCommentId } });
    }
  }
}
