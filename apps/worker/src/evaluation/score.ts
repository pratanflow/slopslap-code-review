import {
  type Dataset,
  describeProvisional,
  EvaluationError,
  findRepeated,
  type Labels,
  type ReferenceDefect,
} from './dataset.js';
import type { CaseResult, Decision, RecordedFinding, SavedRun } from './run-record.js';

/** A share with the numbers behind it. The value is null if there is nothing to divide by. */
export interface Rate {
  value: number | null;
  of: number;
  count: number;
}

export interface Scores {
  cases: number;
  /** All defects that the labels name, also those that the model never proposed. */
  references: number;
  criticalReferences: number;
  detected: number;
  refuted: number;
  missed: number;
  precision: Rate;
  recall: Rate;
  criticalRecall: Rate;
  f1: number | null;
  duplicates: Rate;
  unresolved: Rate;
  /** Every candidate by the outcome of its check. Defects and advisories are separate. */
  outcomes: Record<RecordedFinding['kind'], Record<string, number>>;
  /** Only of reports that match a reference defect. */
  quality: { evidence: Rate & { notJudged: number }; location: Rate; severity: Rate };
}

export interface Resources {
  requests: number;
  retries: number;
  /** Null if OpenRouter did not report a part of it. */
  inputTokens: number | null;
  /** The part of the input tokens that cost less, because the provider had kept them. */
  cachedInputTokens: number | null;
  outputTokens: number | null;
  cost: number | null;
  costPerPullRequest: number | null;
  costPerValidFinding: number | null;
  /** Of one case, in seconds. */
  latency: { median: number | null; p95: number | null };
}

export interface Report {
  /** The version of the labels that the scores use. They may be newer than the run. */
  labels: {
    version: string;
    areNewer: boolean;
  };
  /** What a model answered in place of a person. The scores are no evidence of quality while there is any. */
  provisional: string[];
  /** Of the finished cases. */
  coverage: { filesTotal: number; filesReviewed: number };
  /** Why there is no complete result. Empty if there is one. */
  problems: string[];
  /** Over the cases that did not fail. */
  scores: Scores;
  byLanguage: Record<string, Scores>;
  /** Of the whole run, with the run that its candidates came from. */
  resources: Resources;
}

/** Compute every number from what was saved. This never asks a model (FR-EVAL-005). */
export function scoreRun(
  dataset: Dataset,
  saved: SavedRun,
  candidateRun: SavedRun | null,
  decisions: Decision[],
): Report {
  const { run, results } = saved;
  if (run.dataset.checksum !== dataset.checksum) {
    throw new EvaluationError(`${run.runId} used other cases than this dataset has now.`);
  }
  const byFinding = new Map(decisions.map((decision) => [decision.findingId, decision]));
  const repeated = findRepeated(decisions.map(({ findingId }) => findingId));
  if (repeated.length > 0) throw new EvaluationError(`These claims have two decisions: ${repeated.join(', ')}.`);

  // Made-up decisions are only for made-up cases (experiments.md, section 1.3).
  // Those of a model are enough to develop with, but not for a final result.
  const allowed = { smoke: ['human', 'fixture'], development: ['human', 'model'], final: ['human'] }[
    run.dataset.partition
  ];
  if (decisions.some(({ decidedBy }) => !allowed.includes(decidedBy))) {
    throw new EvaluationError(`${run.runId} has decisions that no person made.`);
  }

  const finished = results.filter(({ status }) => status === 'complete');
  const failed = results.filter(({ status }) => status === 'failed');
  const processed = new Set(results.map(({ caseId }) => caseId));
  const skipped = run.dataset.caseIds.filter((caseId) => !processed.has(caseId));
  const reported = finished.flatMap(({ caseId, findings }) =>
    findings.filter(isReported).map((finding) => ({ caseId, ...finding })),
  );
  for (const { caseId, findingId } of reported) {
    const decision = byFinding.get(findingId);
    if (decision?.verdict !== 'match') continue;
    if (!dataset.labels.get(caseId)?.defects.some(({ defectId }) => defectId === decision.defectId)) {
      throw new EvaluationError(`The decision about ${findingId} names a defect that ${caseId} does not have.`);
    }
  }

  const named = (verdict?: Decision['verdict']) =>
    reported.filter(({ findingId }) => byFinding.get(findingId)?.verdict === verdict).map(({ findingId }) => findingId);
  const list = (text: string, names: string[]) => (names.length > 0 ? [`${text}: ${names.join(', ')}`] : []);
  const problems = [
    ...list(
      'Failed cases',
      failed.map(({ caseId, failure }) => `${caseId} (${failure})`),
    ),
    ...list('Cases that were not reviewed', skipped),
    ...list('Reports without a decision', named(undefined)),
    ...list('True reports that the labels do not have', named('missing-reference')),
  ];

  const byModel = reported.filter(({ findingId }) => byFinding.get(findingId)?.decidedBy === 'model').length;
  const score = (some: CaseResult[]) => computeScores(some, dataset.labels, byFinding);
  const languages = [...new Set(dataset.cases.map(({ language }) => language))].sort();
  const caseLanguage = new Map(dataset.cases.map(({ caseId, language }) => [caseId, language]));
  const scores = score(finished);
  const count = (read: (result: CaseResult) => number) => finished.reduce((total, one) => total + read(one), 0);
  return {
    labels: {
      version: dataset.version,
      areNewer: run.dataset.labelsChecksum !== dataset.labelsChecksum,
    },
    provisional: [
      ...(dataset.provisional.length > 0 ? [describeProvisional(dataset.provisional)] : []),
      ...(byModel > 0 ? [`PROVISIONAL. A model decided about ${byModel} of ${reported.length} reports.`] : []),
    ],
    coverage: { filesTotal: count((one) => one.filesTotal), filesReviewed: count((one) => one.filesReviewed) },
    problems,
    scores,
    byLanguage: Object.fromEntries(
      languages.map((language) => [
        language,
        score(finished.filter(({ caseId }) => caseLanguage.get(caseId) === language)),
      ]),
    ),
    resources: measureResources(results, candidateRun?.results ?? [], scores.precision.count),
  };
}

/** Advisories, open questions, and claims that repeat another one are no reports of a defect (NFR-AI-003). */
export function isReported({ kind, outcome, duplicateOf }: RecordedFinding): boolean {
  return kind === 'defect' && duplicateOf === null && (outcome === 'unverified' || outcome === 'valid');
}

function computeScores(results: CaseResult[], labels: Map<string, Labels>, decisions: Map<string, Decision>): Scores {
  const references = results.flatMap(({ caseId }) => labels.get(caseId)!.defects);
  const byId = new Map(references.map((defect) => [defect.defectId, defect]));
  const all = results.flatMap(({ findings }) => findings);
  const reported = all.filter(isReported);
  const matches: { finding: RecordedFinding; defect: ReferenceDefect; decision: Decision }[] = [];
  let refuted = 0;
  for (const finding of reported) {
    const decision = decisions.get(finding.findingId);
    if (decision?.verdict === 'match') matches.push({ finding, decision, defect: byId.get(decision.defectId)! });
    if (decision?.verdict === 'refuted') refuted++;
  }
  const detected = new Set(matches.map(({ defect }) => defect.defectId));
  const critical = references.filter(({ severity }) => severity === 'critical');

  // A repeated report is still true, so it counts for precision. Recall counts each defect once.
  const precision = rate(matches.length, matches.length + refuted);
  const recall = rate(detected.size, references.length);
  const judged = matches.filter(({ decision }) => decision.hasSupportingEvidence !== null);
  const count = (kind: RecordedFinding['kind']) => {
    const outcomes: Record<string, number> = {};
    for (const one of all)
      if (one.kind === kind) outcomes[one.outcome ?? 'failed'] = (outcomes[one.outcome ?? 'failed'] ?? 0) + 1;
    return outcomes;
  };
  return {
    ...{ cases: results.length, references: references.length, criticalReferences: critical.length },
    ...{ detected: detected.size, refuted, missed: references.length - detected.size, precision, recall },
    criticalRecall: rate(critical.filter(({ defectId }) => detected.has(defectId)).length, critical.length),
    f1: harmonicMean(precision.value, recall.value),
    duplicates: rate(matches.length - detected.size, reported.length),
    unresolved: rate(all.filter(({ outcome }) => outcome === 'unresolved').length, all.length),
    outcomes: { defect: count('defect'), advisory: count('advisory') },
    quality: {
      evidence: {
        ...rate(judged.filter(({ decision }) => decision.hasSupportingEvidence).length, judged.length),
        notJudged: matches.length - judged.length,
      },
      location: rate(matches.filter(({ finding, defect }) => overlaps(finding, defect)).length, matches.length),
      severity: rate(
        matches.filter(
          ({ finding, defect }) => 'severity' in finding.candidate && finding.candidate.severity === defect.severity,
        ).length,
        matches.length,
      ),
    },
  };
}

const rate = (count: number, of: number): Rate => ({ value: of === 0 ? null : count / of, of, count });

function harmonicMean(precision: number | null, recall: number | null): number | null {
  if (precision === null || recall === null) return null;
  if (precision + recall === 0) return 0;
  return (2 * precision * recall) / (precision + recall);
}

function overlaps({ candidate: { location } }: RecordedFinding, { location: expected }: ReferenceDefect): boolean {
  return (
    location.path === expected.path && location.startLine <= expected.endLine && location.endLine >= expected.startLine
  );
}

function measureResources(results: CaseResult[], candidateResults: CaseResult[], valid: number): Resources {
  const all = [...results, ...candidateResults];
  const usage = all.flatMap((result) => result.usage);
  const sum = (values: (number | null)[]) =>
    values.some((value) => value === null) ? null : values.reduce<number>((total, value) => total + value!, 0);
  const cost = sum(usage.map((one) => one.cost));
  const earlier = new Map(candidateResults.map(({ caseId, seconds }) => [caseId, seconds]));
  const seconds = results
    .filter(({ status }) => status === 'complete')
    .map((result) => result.seconds + (earlier.get(result.caseId) ?? 0))
    .sort((a, b) => a - b);
  const percentile = (share: number) => seconds[Math.max(0, Math.ceil(seconds.length * share) - 1)] ?? null;
  return {
    requests: usage.length,
    retries: all.reduce((total, result) => total + result.retries, 0),
    inputTokens: sum(usage.map(({ inputTokens }) => inputTokens)),
    cachedInputTokens: sum(usage.map(({ cachedInputTokens }) => cachedInputTokens)),
    outputTokens: sum(usage.map(({ outputTokens }) => outputTokens)),
    cost,
    costPerPullRequest: cost === null || results.length === 0 ? null : cost / results.length,
    costPerValidFinding: cost === null || valid === 0 ? null : cost / valid,
    latency: { median: percentile(0.5), p95: percentile(0.95) },
  };
}
