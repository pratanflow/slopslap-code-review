import { appendFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CoverageGap } from '@slopslap/backend';
import { z } from 'zod';
import type { Usage } from '../inference/inference-client.js';
import { advisoryCandidate, defectCandidate } from '../pipeline/candidate-prompt.js';
import { evidence } from '../pipeline/line-range.js';
import { defectChecks } from '../pipeline/verdict-prompt.js';
import { judgeAnswer } from './judge-prompt.js';
import { EvaluationError, PARTITIONS, parseJson, readLines, readText } from './dataset.js';

/** Increase this whenever a counting rule in score.ts changes. Results of different rules cannot be compared. */
export const SCORING_RULES = 'scoring-1';

const share = z.number().min(0).max(1);
/** What a configuration must reach. Fixed before a run, and saved with it (NFR-AI-001). */
export const criteria = z.strictObject({
  minimumPrecision: share,
  minimumRecall: share,
  minimumCriticalRecall: share,
  /** With fewer cases or defects than this, there is no decision. */
  minimumCases: z.int().positive(),
  minimumDefects: z.int().positive(),
  minimumCriticalDefects: z.int().positive(),
});
export type Criteria = z.infer<typeof criteria>;

const run = z.strictObject({
  runId: z.string(),
  experimentId: z.string(),
  /** A run that was stopped stays "running". */
  status: z.enum(['running', 'complete', 'incomplete']),
  startedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
  /** The run that asked for the candidates, or null if this one did. */
  candidatesFrom: z.string().nullable(),
  dataset: z.strictObject({
    version: z.string(),
    checksum: z.string(),
    labelsChecksum: z.string(),
    partition: z.enum(PARTITIONS),
    caseIds: z.array(z.string()),
  }),
  configuration: z.strictObject({
    verification: z.enum(['none', 'llm']),
    model: z.string(),
    /** Checks critical and high defects again. Runs before `verdict-7` do not have it. */
    checkModel: z.string().nullable().default(null),
    prompts: z.record(z.string(), z.string()),
    temperature: z.literal('default of the provider'),
    seed: z.literal('none'),
  }),
  criteria: criteria.nullable(),
  scoringRules: z.string(),
  costBasis: z.literal('US dollars as charged by OpenRouter'),
  environment: z.strictObject({
    /** The commit of Slopslap, or null outside a Git checkout. */
    revision: z.string().nullable(),
    hasUncommittedChanges: z.boolean().nullable(),
    node: z.string(),
    platform: z.string(),
  }),
});
export type Run = z.infer<typeof run>;

const answerUsage = z.strictObject({
  generationId: z.string(),
  requestedModel: z.string(),
  model: z.string(),
  provider: z.string().nullable(),
  inputTokens: z.number().nullable(),
  /** Runs from before this was recorded do not have it. */
  cachedInputTokens: z.number().nullable().default(null),
  outputTokens: z.number().nullable(),
  cost: z.number().nullable(),
  durationMs: z.number(),
}) satisfies z.ZodType<Usage>;
const usage = answerUsage.extend({ stage: z.enum(['candidates', 'verification', 'deduplication', 'comparison']) });

const finding = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('defect'), candidate: defectCandidate, ...common() }),
  z.strictObject({ kind: z.literal('advisory'), candidate: advisoryCandidate, ...common() }),
]);
function common() {
  return {
    /** Unique in the run that asked for the candidates. A run that verifies them keeps it. */
    findingId: z.string(),
    bundle: z.string(),
    /** "unverified" is reported as it is, like "valid". Null means that the check failed. */
    outcome: z.enum(['unverified', 'valid', 'invalid', 'unresolved']).nullable(),
    evidence: z.array(evidence),
    question: z.string().nullable(),
    assessments: z.number(),
    /** What the first assessment said, if a second one was possible. Runs before `verdict-7` do not have it. */
    firstVerdict: z.enum(['valid', 'invalid', 'uncertain']).nullable().default(null),
    /** Why a defect counts or not. Runs before `verdict-5` do not have it. */
    checks: defectChecks.nullable().default(null),
    /** The claim that a report shows in place of this one. */
    duplicateOf: z.string().nullable().default(null),
  };
}
export type RecordedFinding = z.infer<typeof finding>;

const caseResult = z.strictObject({
  caseId: z.string(),
  status: z.enum(['complete', 'failed']),
  /** Why the case failed, such as "unroutable". */
  failure: z.string().nullable(),
  /** Of every question that this run asked. It does not include the run that the candidates came from. */
  usage: z.array(usage),
  /** How often the review continued after a failure that may pass. */
  retries: z.number(),
  seconds: z.number(),
  filesTotal: z.number(),
  filesReviewed: z.number(),
  gaps: z.array(z.custom<CoverageGap>((value) => typeof value === 'object' && value !== null)),
  /** Claims about code that the model did not see. They are never reported. */
  unsupported: z.number(),
  findings: z.array(finding),
});
export type CaseResult = z.infer<typeof caseResult>;

/** What a reported defect turned out to be. Made once for a claim, whichever run reports it. */
const decision = z.discriminatedUnion('verdict', [
  z.strictObject({ verdict: z.literal('match'), defectId: z.string(), ...reasons() }),
  z.strictObject({ verdict: z.literal('refuted'), ...reasons() }),
  /** The claim is true, but the labels do not have it. They must be corrected before scoring. */
  z.strictObject({ verdict: z.literal('missing-reference'), ...reasons() }),
]);
function reasons() {
  return {
    findingId: z.string(),
    /** A decision of a model is provisional. It counts only during development, until a person has decided. */
    decidedBy: z.enum(['human', 'fixture', 'model']),
    rationale: z.string().min(1),
    /** Whether the evidence of the claim supports it. Null if nobody judged that. */
    hasSupportingEvidence: z.boolean().nullable(),
  };
}
export type Decision = z.infer<typeof decision>;

const judgedPair = z.strictObject({
  findingId: z.string(),
  defectId: z.string(),
  result: z.enum(['match', 'distinct', 'undecided', 'failed']),
  answer: judgeAnswer.nullable(),
  failure: z.string().nullable(),
});
export type JudgedPair = z.infer<typeof judgedPair>;

/** What a model suggested about the reports of a run. It is separate from the decisions, and scores never use it. */
const judgment = z.strictObject({
  judgmentId: z.string(),
  runId: z.string(),
  status: z.enum(['running', 'complete', 'incomplete']),
  startedAt: z.iso.datetime(),
  labelsChecksum: z.string(),
  model: z.string(),
  promptVersion: z.string(),
  searchRules: z.string(),
  pairs: z.array(judgedPair),
  /** Not part of the cost of a review. */
  usage: z.array(answerUsage),
});
export type Judgment = z.infer<typeof judgment>;

export interface SavedRun {
  run: Run;
  results: CaseResult[];
}

/** Keeps each run in its own folder. Nothing replaces an earlier run (FR-EVAL-005). */
export class RunStore {
  constructor(private readonly directory: string) {}

  create(value: Run): void {
    mkdirSync(this.pathOf(value.runId), { recursive: true });
    // "wx" fails if the run exists.
    writeFileSync(this.pathOf(value.runId, 'run.json'), format(value), { flag: 'wx' });
    writeFileSync(this.pathOf(value.runId, 'cases.jsonl'), '');
  }

  /** Save each case at once, so that it survives if a later one stops the run. */
  add(runId: string, result: CaseResult): void {
    appendFileSync(this.pathOf(runId, 'cases.jsonl'), `${JSON.stringify(result)}\n`);
  }

  finish(value: Run): void {
    writeFileSync(this.pathOf(value.runId, 'run.json'), format(value));
  }

  read(runId: string): SavedRun {
    if (!/^[\w.-]+$/.test(runId) || !existsSync(this.pathOf(runId, 'run.json'))) {
      throw new EvaluationError(`There is no run ${runId} in ${this.directory}.`);
    }
    const saved = parseJson(run, readText(this.pathOf(runId, 'run.json')), `The record of ${runId}`);
    return { run: saved, results: readLines(this.pathOf(runId, 'cases.jsonl'), caseResult) };
  }

  /** Read the decisions about the claims of a run. They are next to the run that asked for the candidates. */
  readDecisions({ runId, candidatesFrom }: Run): Decision[] {
    const path = this.decisionsPath(candidatesFrom ?? runId);
    const all = existsSync(path) ? readLines(path, decision) : [];
    const byPerson = new Set(all.flatMap((one) => (one.decidedBy === 'human' ? [one.findingId] : [])));
    return all.filter((one) => one.decidedBy !== 'model' || !byPerson.has(one.findingId));
  }

  addDecision(runId: string, value: Decision): void {
    const path = this.decisionsPath(runId);
    // A person may have edited the file and left out the last line break.
    const isOpen = existsSync(path) && !/(^|\n)$/.test(readText(path));
    appendFileSync(path, `${isOpen ? '\n' : ''}${JSON.stringify(value)}\n`);
  }

  saveJudgment(value: Judgment): void {
    mkdirSync(this.pathOf(value.runId, 'judgments'), { recursive: true });
    const path = this.pathOf(value.runId, join('judgments', `${value.judgmentId}.json`));
    writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
  }

  readJudgments(runId: string): Judgment[] {
    const directory = this.pathOf(runId, 'judgments');
    if (!existsSync(directory)) return [];
    const names = readdirSync(directory).filter((name) => name.endsWith('.json'));
    return names.map((name) => parseJson(judgment, readText(join(directory, name)), `The judgment ${name}`));
  }

  decisionsPath(runId: string): string {
    return this.pathOf(runId, 'decisions.jsonl');
  }

  private pathOf(runId: string, file = ''): string {
    return join(this.directory, runId, file);
  }
}

const format = (value: Run) => `${JSON.stringify(value, null, 2)}\n`;
