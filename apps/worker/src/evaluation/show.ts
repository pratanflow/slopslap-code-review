import type { Comparison } from './compare.js';
import type { Audit } from './audit.js';
import type { Judgment, Run } from './run-record.js';
import type { Rate, Report, Scores } from './score.js';

const UNAVAILABLE = 'unavailable';
const percent = (value: number | null) => (value === null ? UNAVAILABLE : `${(value * 100).toFixed(1)}%`);
const dollars = (value: number | null) => (value === null ? UNAVAILABLE : `$${value.toFixed(4)}`);
const seconds = (value: number | null) => (value === null ? UNAVAILABLE : `${value.toFixed(1)} s`);
const describeRate = ({ value, count, of }: Rate) => `${percent(value)} (${count} of ${of})`;

export function showReport(
  run: Run,
  { labels, provisional, coverage, problems, scores, byLanguage, resources }: Report,
): string {
  const { dataset, configuration } = run;
  const { quality } = scores;
  return [
    `${run.experimentId}, run ${run.runId}`,
    `Dataset ${dataset.version}, ${dataset.partition}, ${dataset.caseIds.length} cases. Model ${configuration.model}, verification: ${configuration.verification}${configuration.checkModel ? `, serious claims: ${configuration.checkModel}` : ''}.`,
    ...(labels.areNewer ? [`The labels were changed after the run. These scores use version ${labels.version}.`] : []),
    ...provisional,
    ...(problems.length > 0
      ? ['', 'INCOMPLETE. The numbers leave out what is listed here.', ...problems.map((one) => `- ${one}`)]
      : []),
    '',
    ...showScores(scores),
    `Reviewed files        ${coverage.filesReviewed} of ${coverage.filesTotal}`,
    `Supporting evidence   ${describeRate(quality.evidence)}, ${quality.evidence.notJudged} not judged`,
    `Correct location      ${describeRate(quality.location)}`,
    `Expected severity     ${describeRate(quality.severity)}`,
    `Checked defects       ${showCounts(scores.outcomes.defect)}`,
    `Checked advisories    ${showCounts(scores.outcomes.advisory)}`,
    '',
    `Cost                  ${dollars(resources.cost)}, ${dollars(resources.costPerPullRequest)} for a pull request, ${dollars(resources.costPerValidFinding)} for a valid finding`,
    `Tokens                ${resources.inputTokens ?? UNAVAILABLE} in (${resources.cachedInputTokens ?? UNAVAILABLE} cached), ${resources.outputTokens ?? UNAVAILABLE} out, ${resources.requests} requests, ${resources.retries} retries`,
    `Time of a case        ${seconds(resources.latency.median)} median, ${seconds(resources.latency.p95)} P95`,
    ...Object.entries(byLanguage).flatMap(([language, own]) => ['', `Only ${language}`, ...showScores(own)]),
  ].join('\n');
}

function showScores(scores: Scores): string[] {
  return [
    `Precision             ${describeRate(scores.precision)}`,
    `Recall                ${describeRate(scores.recall)}`,
    `Critical recall       ${describeRate(scores.criticalRecall)}`,
    `F1                    ${percent(scores.f1)}`,
    `Duplicates            ${describeRate(scores.duplicates)}`,
    `Unresolved            ${describeRate(scores.unresolved)}`,
  ];
}

function showCounts(counts: Record<string, number>): string {
  return (
    Object.entries(counts)
      .map(([name, count]) => `${count} ${name}`)
      .join(', ') || 'none'
  );
}

export function showComparison(
  baseline: Run,
  candidate: Run,
  { obstacles, configuration, differences, decision }: Comparison,
): string {
  const formats = {
    points: [percent, (change: number) => `${(change * 100).toFixed(1)} percentage points`],
    dollars: [dollars, (change: number) => `$${change.toFixed(4)}`],
    seconds: [seconds, (change: number) => `${change.toFixed(1)} s`],
    tokens: [(value: number | null) => String(value ?? UNAVAILABLE), String],
  } as const;
  return [
    `Baseline   ${baseline.runId} (${baseline.experimentId})`,
    `Candidate  ${candidate.runId} (${candidate.experimentId})`,
    ...configuration.map((change) => `- ${change}`),
    '',
    ...(obstacles.length > 0
      ? ['These runs cannot be compared.', ...obstacles.map((one) => `- ${one}`)]
      : differences.map(({ name, unit, baseline: before, candidate: after, change }) => {
          const [format, formatChange] = formats[unit];
          const signed =
            change === null
              ? 'no difference, because a value is unavailable'
              : `${change > 0 ? '+' : ''}${formatChange(change)}`;
          return `${name.padEnd(26)}${format(before)} → ${format(after)}, ${signed}`;
        })),
    '',
    `Quality decision: ${decision.result}`,
    ...(obstacles.length > 0 ? [] : decision.reasons.map((reason) => `- ${reason}`)),
  ].join('\n');
}

export function showPairs(
  pairs: { findingId: string; defectId: string; reasons: string[] }[],
  reports: number,
): string {
  return [
    ...pairs.map(({ findingId, defectId, reasons }) => `${findingId} and ${defectId}: ${reasons.join(', ')}`),
    `${reports} reports, ${pairs.length} questions for a judge.`,
  ].join('\n');
}

/** Leave out the answers. Whoever decides next should not know them yet. */
export function showJudgment({ judgmentId, status, pairs, usage }: Judgment): string {
  const failed = pairs.filter(({ result }) => result === 'failed');
  const cost = usage.some((one) => one.cost === null) ? null : usage.reduce((total, one) => total + one.cost!, 0);
  return [
    `Judgment ${judgmentId} is ${status}. ${pairs.length - failed.length} pairs were answered for ${dollars(cost)}.`,
    ...failed.map(({ findingId, defectId, failure }) => `- ${findingId} and ${defectId}: ${failure}`),
    'Its answers are hidden until you have decided. Then run: evaluate audit.',
  ].join('\n');
}

export function showAudits(audits: Audit[]): string {
  if (audits.length === 0) return 'No judge answered about these runs and labels.';
  return audits
    .map((audit) =>
      [
        `${audit.model}, ${audit.promptVersion}, ${audit.searchRules}: ${audit.pairs} pairs with a decision of a person`,
        `False matches          ${describeRate(audit.falseMatches)}`,
        `Missed matches         ${describeRate(audit.missedMatches)}`,
        `Undecided              ${describeRate(audit.undecided)}`,
        `Failed                 ${audit.failed}`,
        `Not found by search    ${describeRate(audit.notFound)}`,
        ...audit.disagreements.flatMap(({ findingId, defectId, judge, person }) => [
          `- ${findingId} and ${defectId}`,
          ...[`  Judge:  ${judge}`, `  Person: ${person}`],
        ]),
      ].join('\n'),
    )
    .join('\n\n');
}
