import { numberSource } from '../pipeline/describe-bundle.js';
import type { ReferenceDefect } from './dataset.js';
import type { Report } from './find-references.js';
import type { Decision, RunStore } from './run-record.js';

const CONTEXT_LINES = 5;

/** Ask the person at the terminal. Null means that the input ended. */
export type Prompt = (question: string) => Promise<string | null>;

/**
 * Show each report without a decision, and save what a person decides. It never shows what a judge or a check said,
 * because the decision must be independent of both. Returns how many reports are still open.
 */
export async function decideReports(
  store: RunStore,
  runId: string,
  reports: Report[],
  print: (text: string) => void,
  prompt: Prompt,
): Promise<number> {
  let open = reports.length;
  for (const [index, report] of reports.entries()) {
    const defects = [...report.plausible.map(({ defect }) => defect), ...report.others];
    print(describeReport(report, defects, `Report ${index + 1} of ${reports.length}`));
    const decision = await askDecision(report, defects, print, prompt);
    if (decision === 'quit') break;
    if (decision === 'skip') continue;
    store.addDecision(runId, decision);
    open--;
  }
  return open;
}

async function askDecision(
  { finding: { findingId } }: Report,
  defects: ReferenceDefect[],
  print: (text: string) => void,
  prompt: Prompt,
): Promise<Decision | 'skip' | 'quit'> {
  const numbers = defects.length > 0 ? `1${defects.length > 1 ? `-${defects.length}` : ''} = this known defect, ` : '';
  const question = `${numbers}r = the report is wrong, m = true but not in the list, s = skip, q = quit: `;
  for (;;) {
    const choice = (await prompt(question))?.trim().toLowerCase();
    if (choice === undefined || choice === 'q') return 'quit';
    if (choice === 's') return 'skip';
    const defect = /^\d+$/.test(choice) ? defects[Number(choice) - 1] : undefined;
    if (!defect && choice !== 'r' && choice !== 'm') {
      print('Please choose one of the listed answers.');
      continue;
    }

    let rationale = '';
    while (!rationale) {
      const answer = await prompt('Why? ');
      if (answer === null) return 'quit';
      rationale = answer.trim();
    }
    const support = await prompt('Does its evidence support the report? y, n, or Enter if you did not check: ');
    if (support === null) return 'quit';
    const hasSupportingEvidence = { y: true, n: false }[support.trim().toLowerCase()] ?? null;
    const common = { findingId, decidedBy: 'human', rationale, hasSupportingEvidence } as const;
    if (defect) return { ...common, verdict: 'match', defectId: defect.defectId };
    return { ...common, verdict: choice === 'r' ? 'refuted' : 'missing-reference' };
  }
}

function describeReport(
  { caseId, workspace, finding, plausible, input }: Report,
  defects: ReferenceDefect[],
  title: string,
): string {
  const { claim, trigger, consequence, location, evidence } = finding.candidate;
  const reasons = new Map(plausible.map((one) => [one.defect.defectId, one.reasons.join(', ')]));
  const text = [
    `\n${'='.repeat(80)}\n${title}, case ${caseId}, ${describeLines(location)}`,
    `Files: ${workspace}`,
    ...[`Claim: ${claim}`, `Trigger: ${trigger}`, `Consequence: ${consequence}`],
    ...evidence.map((one) => `Evidence: ${describeLines(one)}: ${one.observation}`),
    '',
    ...showCode(location, input.sources),
    '',
    defects.length > 0 ? 'Known defects of this case:' : 'This case has no known defects.',
    ...defects.flatMap(({ defectId, location, rootCause, trigger, impact }, index) => [
      `${index + 1}. ${describeLines(location)} (${reasons.get(defectId) ?? 'nothing in common found'})`,
      ...[`   Cause: ${rootCause}`, `   Trigger: ${trigger}`, `   Impact: ${impact}`],
    ]),
  ].join('\n');
  return forTerminal(text);
}

/** Untrusted code, and what a model wrote after it read some, must not control the terminal. */
export const forTerminal = (text: string) =>
  text.replace(/[\p{Cc}\p{Cf}]/gu, (character) => (character === '\n' ? character : ' '));

export const describeLines = ({ path, startLine, endLine }: ReferenceDefect['location']) =>
  `${path}:${startLine}${endLine > startLine ? `-${endLine}` : ''}`;

export function showCode(
  { path, startLine, endLine }: ReferenceDefect['location'],
  sources: Map<string, string>,
): string[] {
  const { lines } = numberSource(sources.get(path) ?? '');
  return lines.slice(Math.max(0, startLine - 1 - CONTEXT_LINES), endLine + CONTEXT_LINES);
}
