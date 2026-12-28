import { describeProvisional } from './dataset.js';
import type { Criteria, Run } from './run-record.js';
import type { Report, Scores } from './score.js';

export interface Comparison {
  /** Why the two runs cannot be compared. Then there are no differences. */
  obstacles: string[];
  /** What the candidate does differently, such as "verification: none → llm". */
  configuration: string[];
  /** The candidate minus the baseline. Null if one of them has no value. */
  differences: {
    name: string;
    unit: 'points' | 'dollars' | 'seconds' | 'tokens';
    baseline: number | null;
    candidate: number | null;
    change: number | null;
  }[];
  decision: QualityDecision;
}

/** Whether the candidate is good enough. This is separate from whether the comparison is complete. */
export interface QualityDecision {
  result: 'passed' | 'failed' | 'inconclusive';
  reasons: string[];
}

interface Scored {
  run: Run;
  report: Report;
}

const SAFEGUARDS = [
  ['Precision', 'precision', 'minimumPrecision'],
  ['Recall', 'recall', 'minimumRecall'],
  ['Critical recall', 'criticalRecall', 'minimumCriticalRecall'],
] as const;

/** Compare two saved runs (FR-EVAL-004). */
export function compareRuns(baseline: Scored, candidate: Scored): Comparison {
  const obstacles = findObstacles(baseline, candidate);
  const configuration = describeDifferences(baseline.run, candidate.run);
  if (obstacles.length > 0) {
    return { obstacles, configuration, differences: [], decision: { result: 'inconclusive', reasons: obstacles } };
  }
  const difference = (
    name: string,
    unit: Comparison['differences'][number]['unit'],
    read: (report: Report) => number | null,
  ) => {
    const [before, after] = [read(baseline.report), read(candidate.report)];
    return {
      name,
      unit,
      baseline: before,
      candidate: after,
      change: before === null || after === null ? null : after - before,
    };
  };
  return {
    obstacles,
    configuration,
    differences: [
      ...SAFEGUARDS.map(([name, key]) => difference(name, 'points', ({ scores }) => scores[key].value)),
      difference('F1', 'points', ({ scores }) => scores.f1),
      difference('Duplicates', 'points', ({ scores }) => scores.duplicates.value),
      difference('Unresolved', 'points', ({ scores }) => scores.unresolved.value),
      difference('Cost of a pull request', 'dollars', ({ resources }) => resources.costPerPullRequest),
      difference('Cost of a valid finding', 'dollars', ({ resources }) => resources.costPerValidFinding),
      difference('Median time', 'seconds', ({ resources }) => resources.latency.median),
      difference('P95 time', 'seconds', ({ resources }) => resources.latency.p95),
      difference('Input tokens', 'tokens', ({ resources }) => resources.inputTokens),
      difference('Output tokens', 'tokens', ({ resources }) => resources.outputTokens),
    ],
    // Unchecked labels cannot show that a configuration is good or bad.
    decision:
      candidate.report.labels.provisional.length > 0
        ? { result: 'inconclusive', reasons: [describeProvisional(candidate.report.labels.provisional)] }
        : decide(baseline.report.scores, candidate.report.scores, candidate.run.criteria),
  };
}

function findObstacles(baseline: Scored, candidate: Scored): string[] {
  const [a, b] = [baseline.run, candidate.run];
  const obstacles: string[] = [];
  const check = (isSame: boolean, text: string) => {
    if (!isSame) obstacles.push(text);
  };
  check(a.dataset.version === b.dataset.version, 'The runs used different versions of the dataset.');
  check(a.dataset.partition === b.dataset.partition, 'The runs used different partitions.');
  check(a.dataset.caseIds.join() === b.dataset.caseIds.join(), 'The runs used different cases.');
  const isSame = a.dataset.checksum === b.dataset.checksum && a.dataset.labelsChecksum === b.dataset.labelsChecksum;
  check(isSame, 'The files or labels of the cases were different.');
  check(a.scoringRules === b.scoringRules, 'The runs used different scoring rules.');
  check(JSON.stringify(a.criteria) === JSON.stringify(b.criteria), 'The runs have different criteria.');
  for (const { run, report } of [baseline, candidate]) {
    for (const problem of report.problems) obstacles.push(`${run.runId} is incomplete. ${problem}`);
  }
  return obstacles;
}

function describeDifferences(a: Run, b: Run): string[] {
  const flatten = ({ configuration: { prompts, ...rest }, environment }: Run) => ({
    ...rest,
    ...Object.fromEntries(Object.entries(prompts).map(([stage, version]) => [`prompt for ${stage}`, version])),
    ...environment,
  });
  const [before, after]: Record<string, unknown>[] = [flatten(a), flatten(b)];
  const names = [...new Set([...Object.keys(before!), ...Object.keys(after!)])];
  const changes = names
    .filter((name) => before![name] !== after![name])
    .map((name) => `${name}: ${before![name] ?? 'none'} → ${after![name] ?? 'none'}`);
  const sameCandidates = (b.candidatesFrom ?? b.runId) === (a.candidatesFrom ?? a.runId);
  return sameCandidates ? changes : [...changes, 'candidates: each run asked for its own'];
}

/** Better F1, cost, or speed never makes up for a failed safeguard (NFR-AI-002). */
export function decide(baseline: Scores, candidate: Scores, criteria: Criteria | null): QualityDecision {
  if (!criteria) return { result: 'inconclusive', reasons: ['The run has no criteria.'] };
  const failures: string[] = [];
  const missing: string[] = [];
  const enough = (name: string, count: number, minimum: number) => {
    if (count < minimum) missing.push(`${name}: ${count}, but the criteria ask for at least ${minimum}.`);
  };
  enough('Cases', candidate.cases, criteria.minimumCases);
  enough('Reference defects', candidate.references, criteria.minimumDefects);
  enough('Critical reference defects', candidate.criticalReferences, criteria.minimumCriticalDefects);
  for (const [name, key, minimum] of SAFEGUARDS) {
    const [before, after] = [baseline[key].value, candidate[key].value];
    if (after === null) missing.push(`${name} is unavailable.`);
    else if (after < criteria[minimum]) failures.push(`${name} is below its minimum.`);
    if (before === null && after !== null) missing.push(`${name} of the baseline is unavailable.`);
    if (before !== null && after !== null && after < before) failures.push(`${name} is lower than in the baseline.`);
  }
  // With too few cases, a bad result can be as much of an accident as a good one.
  if (missing.length > 0) return { result: 'inconclusive', reasons: [...missing, ...failures] };
  return failures.length > 0 ? { result: 'failed', reasons: failures } : { result: 'passed', reasons: [] };
}
