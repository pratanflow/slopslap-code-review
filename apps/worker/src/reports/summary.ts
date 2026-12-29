import { type CoverageGap, describeGap } from '@slopslap/backend';
import type { AdvisoryCandidate, DefectCandidate } from '../pipeline/candidate-prompt.js';
import type { Evidence } from '../pipeline/line-range.js';
import type { Coverage } from '../reviews/coverage.js';
import { linksTo } from './code-links.js';
import { describeRecording, type RecordingResult } from './describe-recording.js';
import { code, plain } from './markdown.js';

/** The first line of every summary. It is invisible on GitHub and lets Slopslap find its comment again. */
export const SUMMARY_MARKER = '<!-- slopslap:summary -->';
/** GitHub accepts 65,536 characters. */
const MAX_LENGTH = 60_000;
/** Space for the titles and closing lines of all sections. */
const SECTIONS_LENGTH = 1000;

const SEVERITIES = ['critical', 'high', 'medium', 'low'] as const;

/** Findings that a report may show. Refuted and unchecked claims are not among them (FR-VERIFY-001). */
export interface ReportFindings {
  defects: { candidate: DefectCandidate; evidence: Evidence[]; recording?: RecordingResult | null }[];
  advisories: { candidate: AdvisoryCandidate; evidence: Evidence[] }[];
  /** Claims that the checks could neither confirm nor refute. */
  unresolved: { candidate: DefectCandidate | AdvisoryCandidate; evidence: Evidence[]; question: string | null }[];
}

export interface Report extends ReportFindings {
  /** Where the code is on GitHub, such as "https://github.com/owner/name". */
  repositoryUrl: string;
  /** Where the dashboard shows this review. Only people with access to the repository can open it. */
  dashboardUrl: string;
  headSha: string;
  coverage: Coverage;
}

/** Write the comment that shows the result of the latest review on a pull request (FR-REPORT-001). */
export function renderSummary(report: Report): string {
  const { coverage, headSha, advisories, unresolved } = report;
  const defects = SEVERITIES.flatMap((severity) =>
    report.defects.filter(({ candidate }) => candidate.severity === severity),
  );
  const link = linksTo(report.repositoryUrl, headSha);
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
    '',
    `[Open the full report](<${report.dashboardUrl}>) in Slopslap. Only people who were given access to this repository can see it.`,
  ].join('\n');
  const foot = '\n\n---\nWritten by AI, which can be wrong or miss problems. The decision to merge is yours.\n';

  // The most important sections get their space first.
  let left = MAX_LENGTH - head.length - foot.length - SECTIONS_LENGTH;
  function section(title: string, items: string[], isCollapsed = false): string {
    if (items.length === 0) return '';
    const [start, end] = isCollapsed
      ? [`\n\n<details>\n<summary>${title}</summary>\n`, '\n\n</details>']
      : [`\n\n### ${title}\n`, ''];
    const omission = (hidden: number) =>
      `\n\n${hidden} more not shown, because the comment is too long. The full report shows everything.`;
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

  const notReviewed = coverage.gaps.filter((gap) => !describeGap(gap).isReviewed);
  const lessContext = coverage.gaps.filter((gap) => describeGap(gap).isReviewed);
  return [
    head,
    section(
      'Confirmed defects',
      defects.map(({ candidate, evidence, recording }) => {
        const reproduction = describeRecording(recording);
        return (
          `- **${capitalize(candidate.severity)}** ${link(candidate.location)}: ${plain(candidate.claim)}\n` +
          `  - When it happens: ${plain(candidate.trigger)}\n` +
          `  - Possible impact: ${plain(candidate.consequence)}\n` +
          (reproduction ? `  - ${reproduction}\n` : '') +
          `  - Evidence in the code:${cite(evidence)}`
        );
      }),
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
    section('Not reviewed', notReviewed.map(describe)),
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
    section(`Reviewed with less context (${lessContext.length})`, lessContext.map(describe), true),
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

function describe(gap: CoverageGap): string {
  const { path, text, specifier } = describeGap(gap);
  return `- ${path ? `${code(path)}: ` : ''}${text}${specifier ? ` (${code(specifier)})` : ''}.`;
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
