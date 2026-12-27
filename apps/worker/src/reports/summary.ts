import type { CoverageGap } from '../context/change.js';
import type { AdvisoryCandidate, DefectCandidate } from '../pipeline/candidate-prompt.js';
import type { Evidence, LineRange } from '../pipeline/line-range.js';
import type { Coverage } from '../reviews/coverage.js';
import { code, plain } from './markdown.js';

/** The first line of every summary. It is invisible on GitHub and lets Slopslap find its comment again. */
export const SUMMARY_MARKER = '<!-- slopslap:summary -->';
/** GitHub accepts 65,536 characters. */
const MAX_LENGTH = 60_000;

const SEVERITIES = ['critical', 'high', 'medium', 'low'] as const;

/** Findings that a report may show. Refuted and unchecked claims are not among them (FR-VERIFY-001). */
export interface ReportFindings {
  defects: { candidate: DefectCandidate; evidence: Evidence[] }[];
  advisories: { candidate: AdvisoryCandidate; evidence: Evidence[] }[];
  /** Claims that the checks could neither confirm nor refute. */
  unresolved: { candidate: DefectCandidate | AdvisoryCandidate; evidence: Evidence[]; question: string | null }[];
}

export interface Report extends ReportFindings {
  /** Where the code is on GitHub, such as "https://github.com/owner/name". */
  repositoryUrl: string;
  headSha: string;
  coverage: Coverage;
}

/** What each gap means for a reader. */
const GAP_TEXTS: Record<Exclude<CoverageGap['reason'], 'review-failed'>, string> = {
  'diff-too-large': 'The change is too large for GitHub to provide',
  'change-not-reviewed': 'The change is too large for one request',
  'file-limit': 'The change has more files than GitHub lists, so some files may be missing here',
  'no-text-diff': 'No text to review, such as an image',
  'sensitive-file': 'Not read, because the file is meant for credentials',
  'secret-hidden': 'Credentials in the file were hidden from the review',
  'file-too-large': 'Only the changed lines were read, because the file is too large',
  'context-limit': 'The rest of the file was left out, because the review reached its size limit',
  'incomplete-file-list': 'The repository has more files than GitHub lists, so imported files may be missing',
  'missing-dependency': 'An imported file was not found',
  'imports-not-followed': 'Imports were not followed, because the language is not supported',
};
const FAILURE_TEXTS = {
  temporary: 'The AI provider did not answer, even after several attempts',
  unroutable: 'No AI provider met the privacy rules, so nothing was sent',
  unusable: 'The AI model gave no usable answer',
  rejected: 'The AI provider refused the request',
};
/** The change itself was not reviewed. Other gaps only mean less context. */
const NOT_REVIEWED: CoverageGap['reason'][] = [
  'diff-too-large',
  'change-not-reviewed',
  'review-failed',
  'file-limit',
  'no-text-diff',
  'sensitive-file',
];

/** Write the comment that shows the result of the latest review on a pull request (FR-REPORT-001). */
export function renderSummary(report: Report): string {
  const { coverage, headSha, advisories, unresolved } = report;
  const defects = SEVERITIES.flatMap((severity) =>
    report.defects.filter(({ candidate }) => candidate.severity === severity),
  );
  const link = ({ path, startLine, endLine }: LineRange) => {
    const file = path.split('/').map(encodeURIComponent).join('/');
    const lines = startLine === endLine ? `${startLine}` : `${startLine}-${endLine}`;
    const anchor = startLine === endLine ? `L${startLine}` : `L${startLine}-L${endLine}`;
    return `[${code(`${path}:${lines}`)}](<${report.repositoryUrl}/blob/${headSha}/${file}#${anchor}>)`;
  };
  const cite = (evidence: Evidence[]) =>
    evidence.map((item) => `\n    - ${link(item)}: ${plain(item.observation)}`).join('');

  const head = [
    SUMMARY_MARKER,
    '## Slopslap review',
    '',
    `Reviewed commit: ${code(headSha)}`,
    '',
    describeCoverage(coverage),
    '',
    `**${count(defects.length, 'confirmed defect')}**${countSeverities(defects)}, ` +
      `${count(advisories.length, 'advisory', 'advisories')}, ` +
      `${count(unresolved.length, 'question')} for human verification.`,
    ...(defects.length === 0 ? ['', describeNoDefects(coverage)] : []),
  ].join('\n');
  const foot = '\n\n---\nWritten by AI, which can be wrong or miss problems. The decision to merge is yours.\n';

  // The most important sections get their space first.
  let left = MAX_LENGTH - head.length - foot.length;
  function section(title: string, items: string[], isCollapsed = false): string {
    if (items.length === 0) return '';
    const [start, end] = isCollapsed
      ? [`\n\n<details>\n<summary>${title}</summary>\n`, '\n\n</details>']
      : [`\n\n### ${title}\n`, ''];
    const omission = (hidden: number) => `\n\n${hidden} more not shown, because the comment is too long.`;
    left -= start.length + end.length + omission(items.length).length;
    let shown = 0;
    let body = '';
    for (const item of items) {
      if (item.length + 1 > left) break;
      body += `\n${item}`;
      left -= item.length + 1;
      shown++;
    }
    return start + body + (shown < items.length ? omission(items.length - shown) : '') + end;
  }

  const notReviewed = coverage.gaps.filter(({ reason }) => NOT_REVIEWED.includes(reason));
  const lessContext = coverage.gaps.filter(({ reason }) => !NOT_REVIEWED.includes(reason));
  return [
    head,
    section(
      'Confirmed defects',
      defects.map(
        ({ candidate, evidence }) =>
          `- **${capitalize(candidate.severity)}** ${link(candidate.location)}: ${plain(candidate.claim)}\n` +
          `  - When it happens: ${plain(candidate.trigger)}\n` +
          `  - Possible impact: ${plain(candidate.consequence)}\n` +
          `  - Evidence in the code:${cite(evidence)}`,
      ),
    ),
    section(
      'Needs Human Verification',
      unresolved.map(
        ({ candidate, evidence, question }) =>
          `- ${link(candidate.location)}, not confirmed: ${plain(candidate.claim)}\n` +
          `  - To find out: ${plain(question ?? candidate.openQuestion ?? 'Is this claim true?')}` +
          (evidence.length > 0 ? `\n  - Known so far:${cite(evidence)}` : ''),
      ),
    ),
    section('Not reviewed', notReviewed.map(describeGap)),
    section(
      `Optional advisories (${advisories.length})`,
      advisories.map(
        ({ candidate, evidence }) =>
          `- ${link(candidate.location)}: ${plain(candidate.claim)}\n` +
          `  - Possible cost: ${plain(candidate.consequence)}\n` +
          `  - Evidence in the code:${cite(evidence)}`,
      ),
      true,
    ),
    section(`Reviewed with less context (${lessContext.length})`, lessContext.map(describeGap), true),
    foot,
  ].join('');
}

function describeCoverage({ status, filesTotal, filesReviewed }: Coverage): string {
  const files = `${filesReviewed} of ${count(filesTotal, 'reviewable file')} reviewed`;
  if (status === 'failed') return `**The review failed.** ${files}.`;
  if (status === 'partial') return `**The review is incomplete.** ${files}.`;
  return `The review is complete. ${files}.`;
}

function describeNoDefects({ status }: Coverage): string {
  if (status === 'failed') return 'Nothing was checked, so this says nothing about the change.';
  if (status === 'partial') return 'This covers only the reviewed part. The rest of the change may contain defects.';
  return 'The change may still contain problems that the review did not find.';
}

function describeGap(gap: CoverageGap): string {
  const text = gap.reason === 'review-failed' ? FAILURE_TEXTS[gap.cause] : GAP_TEXTS[gap.reason];
  if (!('path' in gap)) return `- ${text}.`;
  const specifier = 'specifier' in gap ? ` (${code(gap.specifier)})` : '';
  return `- ${code(gap.path)}: ${text}${specifier}.`;
}

function countSeverities(defects: Report['defects']): string {
  const counts = SEVERITIES.map((severity) => ({
    severity,
    total: defects.filter(({ candidate }) => candidate.severity === severity).length,
  })).filter(({ total }) => total > 0);
  return counts.length > 0 ? ` (${counts.map(({ severity, total }) => `${total} ${severity}`).join(', ')})` : '';
}

function count(total: number, one: string, many = `${one}s`): string {
  return `${total} ${total === 1 ? one : many}`;
}

function capitalize(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}
