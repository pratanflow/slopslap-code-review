import { join } from 'node:path';
import { describeChange } from '../context/change.js';
import { collectInput, type ReviewInput } from '../context/review-input.js';
import { type Dataset, EvaluationError, openWorkspace, type ReferenceDefect } from './dataset.js';
import type { RecordedFinding, SavedRun } from './run-record.js';
import { isReported } from './score.js';

/** Increase this whenever a rule below changes. */
export const SEARCH_RULES = 'search-1';

/** A reported defect, and the known defects of its case. */
export interface Report {
  caseId: string;
  /** The folder with all files of the case. */
  workspace: string;
  finding: Extract<RecordedFinding, { kind: 'defect' }>;
  /** The known defects that it may describe, and why. */
  plausible: { defect: ReferenceDefect; reasons: string[] }[];
  /** All others. The search can be wrong, so a person also sees these. */
  others: ReferenceDefect[];
  /** What the reviewer could see, without credentials. */
  input: ReviewInput;
}

/** Collect the reports that need a decision, with the known defects that each may describe. Asks no model. */
export async function findReports(
  dataset: Dataset,
  { run, results }: SavedRun,
  signal: AbortSignal,
): Promise<Report[]> {
  if (run.dataset.checksum !== dataset.checksum) {
    throw new EvaluationError(`${run.runId} used other cases than this dataset has now.`);
  }
  const reports: Report[] = [];
  for (const { caseId, status, findings } of results) {
    if (status !== 'complete') continue;
    const { baseSha, headSha } = dataset.cases.find((one) => one.caseId === caseId)!;
    const { files, revision } = openWorkspace(dataset.directory, caseId);
    const input = await collectInput(describeChange({ baseSha, headSha, files }), revision, signal);
    const { defects } = dataset.labels.get(caseId)!;
    for (const finding of findings) {
      if (finding.kind !== 'defect' || !isReported(finding)) continue;
      const searched = defects.map((defect) => ({ defect, reasons: findReasons(finding, defect, input) }));
      reports.push({
        ...{ caseId, finding, input, workspace: join(dataset.directory, 'workspaces', caseId, 'files') },
        plausible: searched.filter(({ reasons }) => reasons.length > 0),
        others: searched.filter(({ reasons }) => reasons.length === 0).map(({ defect }) => defect),
      });
    }
  }
  return reports;
}

/** A different line never rules out a match, because one mistake can be reported at several places. */
function findReasons(
  { candidate }: Report['finding'],
  defect: ReferenceDefect,
  { bundles, sources }: ReviewInput,
): string[] {
  const { location, claim, trigger, consequence, evidence } = candidate;
  const reasons: string[] = [];
  if (location.path === defect.location.path) {
    const { startLine, endLine } = defect.location;
    reasons.push(location.startLine <= endLine && location.endLine >= startLine ? 'same lines' : 'same file');
  } else {
    const isLinked = bundles.some(({ files, related, available }) => {
      const paths = new Set([...files.map(({ path }) => path), ...related, ...available]);
      return paths.has(location.path) && paths.has(defect.location.path);
    });
    if (isLinked) reasons.push('linked files');
  }
  const linesOf = ({ path, startLine, endLine }: ReferenceDefect['location']) =>
    (sources.get(path) ?? '')
      .split('\n')
      .slice(startLine - 1, endLine)
      .join('\n');
  const inClaim = findNames([
    claim,
    trigger,
    consequence,
    ...evidence.map((one) => one.observation),
    linesOf(location),
  ]);
  const inDefect = findNames([defect.rootCause, defect.trigger, defect.impact, linesOf(defect.location)]);
  const shared = [...inClaim].filter((name) => inDefect.has(name));
  if (shared.length > 0) reasons.push(`both name ${shared.slice(0, 3).join(', ')}`);
  return reasons;
}

/** Find words that can only be names in code, such as "deleteOrder" or "order_id". Others are too common. */
function findNames(texts: string[]): Set<string> {
  const words = texts.join('\n').match(/[A-Za-z_$][\w$]*/g) ?? [];
  return new Set(words.filter((word) => /[a-z\d][A-Z]|[A-Za-z\d]_[A-Za-z\d]/.test(word)));
}
