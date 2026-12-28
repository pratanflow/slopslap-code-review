import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { EvaluationError, hash, type Labels, openWorkspace } from './dataset.js';
import { describeLines, forTerminal, type Prompt, showCode } from './decide.js';
import { type Draft, type DraftDefect, readLinesIfAny } from './sources.js';

const SEVERITIES = { c: 'critical', h: 'high', m: 'medium', l: 'low' } as const;
type SeverityLetter = keyof typeof SEVERITIES;

/** What a person says about one suggested defect. */
const labelCheck = z.strictObject({
  caseId: z.string(),
  defectId: z.string(),
  /** Of the suggestion and the files that it describes. A check of an older version counts for nothing. */
  draftChecksum: z.string(),
  checkedBy: z.literal('human'),
  checkedAt: z.iso.datetime(),
  /** The three values of dataset.md, section 5.1. */
  validity: z.enum(['confirmed', 'refuted', 'unresolved']),
  severity: z.enum(['critical', 'high', 'medium', 'low']).nullable(),
  /** Empty if the person agrees with the description. */
  rationale: z.string(),
  /** What the check cost in working time. */
  seconds: z.number().nonnegative(),
});
export type LabelCheck = z.infer<typeof labelCheck>;

export const readChecks = (directory: string) => readLinesIfAny(join(directory, 'checks.jsonl'), labelCheck);

export interface LabelProgress {
  cases: number;
  labelled: number;
  /** Suggestions without an answer, in cases without labels. */
  open: number;
}

/**
 * Show each suggested defect with its code, and save every answer at once. A case gets its labels when all its
 * suggestions have an answer. Only confirmed defects become labels.
 */
export async function labelCases(
  directory: string,
  drafts: Draft[],
  checksums: Map<string, string>,
  labelled: Set<string>,
  print: (text: string) => void,
  prompt: Prompt,
): Promise<LabelProgress> {
  const checks = readChecks(directory);
  const cases = drafts
    .filter(({ caseId }) => !labelled.has(caseId))
    .map((draft) => {
      const checksum = checksums.get(draft.caseId);
      if (!checksum) throw new EvaluationError(`cases.jsonl has no case ${draft.caseId}.`);
      const defects = draft.defects.map((defect) => {
        const draftChecksum = hash(JSON.stringify([checksum, defect]));
        // A later answer replaces an earlier one.
        return { defect, draftChecksum, check: checks.findLast((one) => one.draftChecksum === draftChecksum) };
      });
      return { caseId: draft.caseId, defects };
    });
  const all = cases.flatMap(({ defects }) => defects);
  const count = () => all.filter(({ check }) => !check).length;

  let done = labelled.size;
  let isStopped = false;
  for (const { caseId, defects } of cases) {
    if (isStopped) break;
    const { contents } = openWorkspace(directory, caseId);
    for (const one of defects) {
      if (one.check) continue;
      const start = performance.now();
      print(describeDraft(caseId, one.defect, contents, directory, `${count()} left`));
      const answer = await askValidity(print, prompt);
      if (answer === 'skip') continue;
      if (answer === 'quit') {
        isStopped = true;
        break;
      }
      one.check = {
        ...{ caseId, defectId: one.defect.defectId, draftChecksum: one.draftChecksum },
        ...{ checkedBy: 'human', checkedAt: new Date().toISOString(), validity: answer.validity },
        severity: answer.validity === 'confirmed' ? (answer.severity ?? one.defect.severity) : null,
        ...{ rationale: answer.rationale, seconds: Math.round((performance.now() - start) / 1000) },
      };
      appendLine(join(directory, 'checks.jsonl'), one.check);
    }
    if (defects.some(({ check }) => !check)) continue;
    const labels: Labels = {
      ...{ caseId, labelledBy: 'human', labelledAt: new Date().toISOString().slice(0, 10) },
      defects: defects.flatMap(({ defect, check }) => {
        if (check!.validity !== 'confirmed') return [];
        const { defectId, location, rootCause, trigger, impact } = defect;
        return [{ defectId, severity: check!.severity!, location, rootCause, trigger, impact }];
      }),
    };
    appendLine(join(directory, 'labels.jsonl'), labels);
    done++;
    print(`\n${caseId} has its labels: ${labels.defects.length} of ${defects.length} suggestions are defects.`);
  }
  return { cases: checksums.size, labelled: done, open: count() };
}

type Answer = Pick<LabelCheck, 'validity' | 'rationale'> & { severity?: LabelCheck['severity'] };

async function askValidity(print: (text: string) => void, prompt: Prompt): Promise<Answer | 'skip' | 'quit'> {
  const question =
    'y = a real defect, c/h/m/l = real, but critical/high/medium/low, n = no defect, u = cannot be settled, s = skip, q = quit: ';
  for (;;) {
    const choice = (await prompt(question))?.trim().toLowerCase();
    if (choice === undefined || choice === 'q') return 'quit';
    if (choice === 's') return 'skip';
    if (choice === 'y') return { validity: 'confirmed', rationale: '' };
    const isSeverity = Object.hasOwn(SEVERITIES, choice);
    if (!isSeverity && choice !== 'n' && choice !== 'u') {
      print('Please choose one of the listed answers.');
      continue;
    }
    let rationale = '';
    while (!rationale) {
      const answer = await prompt(choice === 'u' ? 'What would settle it? ' : 'Why? ');
      if (answer === null) return 'quit';
      rationale = answer.trim();
    }
    if (isSeverity) return { validity: 'confirmed', severity: SEVERITIES[choice as SeverityLetter], rationale };
    return { validity: choice === 'n' ? 'refuted' : 'unresolved', rationale };
  }
}

function describeDraft(
  caseId: string,
  { defectId, severity, location, rootCause, trigger, impact, checked }: DraftDefect,
  contents: Map<string, string>,
  directory: string,
  progress: string,
): string {
  return forTerminal(
    [
      `\n${'='.repeat(80)}\n${defectId}, ${describeLines(location)} (${progress})`,
      `Files: ${join(directory, 'workspaces', caseId, 'files')}`,
      ...[`Cause: ${rootCause}`, `Trigger: ${trigger}`, `Impact: ${impact}`],
      ...[`Suggested severity: ${severity}`, `Checked by the model: ${checked}`, ''],
      ...showCode(location, contents),
      '',
    ].join('\n'),
  );
}

/** Add a line, also after a person has edited the file and left out the last line break. */
function appendLine(path: string, value: unknown): void {
  const isOpen = existsSync(path) && /[^\n]$/.test(readFileSync(path, 'utf8'));
  appendFileSync(path, `${isOpen ? '\n' : ''}${JSON.stringify(value)}\n`);
}
