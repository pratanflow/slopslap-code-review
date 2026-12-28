import { randomBytes } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import { type InferenceClient, TransientInferenceError, UnusableAnswerError } from '../inference/inference-client.js';
import type { ReferenceDefect } from './dataset.js';
import { type Report, SEARCH_RULES } from './find-references.js';
import { concludeAnswer, describePair, JUDGE_INSTRUCTIONS, JUDGE_PROMPT_VERSION, judgeAnswer } from './judge-prompt.js';
import { MAX_ATTEMPTS, retryDelay } from './review-case.js';
import type { Judgment, JudgedPair, Run, RunStore } from './run-record.js';

/** Includes the tokens that a model uses to think. */
const MAX_ANSWER_TOKENS = 4_000;
const CONCURRENT_QUESTIONS = 3;

export interface JudgeRequest {
  run: Run;
  reports: Report[];
  labelsChecksum: string;
  model: string;
  client: Pick<InferenceClient, 'ask'>;
  wait?: (ms: number) => Promise<unknown>;
}

/**
 * Ask a model which reports describe which known defects. The answers are suggestions: scores only use the decisions
 * of a person (experiments.md, section 1.3). Every answer is saved at once.
 */
export async function judgeReports(store: RunStore, request: JudgeRequest, signal: AbortSignal): Promise<Judgment> {
  const { run, reports, labelsChecksum, model } = request;
  const startedAt = new Date().toISOString();
  const judgment: Judgment = {
    judgmentId: `${startedAt.slice(0, 19).replaceAll(':', '-')}-${randomBytes(3).toString('hex')}`,
    ...{ runId: run.runId, status: 'running', startedAt, labelsChecksum, model },
    ...{ promptVersion: JUDGE_PROMPT_VERSION, searchRules: SEARCH_RULES, pairs: [], usage: [] },
  };
  store.saveJudgment(judgment);
  const pairs = reports.flatMap((report) => report.plausible.map(({ defect }) => ({ report, defect })));
  for (let start = 0; start < pairs.length && !signal.aborted; start += CONCURRENT_QUESTIONS) {
    const batch = pairs.slice(start, start + CONCURRENT_QUESTIONS);
    judgment.pairs.push(...(await Promise.all(batch.map((pair) => judgePair(pair, judgment, request, signal)))));
    store.saveJudgment(judgment);
  }
  const isComplete =
    judgment.pairs.length === pairs.length && judgment.pairs.every(({ result }) => result !== 'failed');
  judgment.status = isComplete ? 'complete' : 'incomplete';
  store.saveJudgment(judgment);
  return judgment;
}

async function judgePair(
  { report, defect }: { report: Report; defect: ReferenceDefect },
  { usage }: Judgment,
  { model, client, wait = (ms) => setTimeout(ms, undefined, { signal }) }: JudgeRequest,
  signal: AbortSignal,
): Promise<JudgedPair> {
  const pair = { findingId: report.finding.findingId, defectId: defect.defectId };
  const question = {
    model,
    instructions: JUDGE_INSTRUCTIONS,
    content: describePair(report, defect),
    answer: judgeAnswer,
    maxTokens: MAX_ANSWER_TOKENS,
  };
  for (let attempt = 1; ; attempt++) {
    try {
      const { answer, usage: used } = await client.ask(question, signal);
      usage.push(used);
      return { ...pair, result: concludeAnswer(answer), answer, failure: null };
    } catch (error) {
      if (error instanceof UnusableAnswerError) usage.push(error.usage);
      const canRetry = error instanceof TransientInferenceError && attempt < MAX_ATTEMPTS && !signal.aborted;
      if (!canRetry) {
        return { ...pair, result: 'failed', answer: null, failure: signal.aborted ? 'stopped' : String(error) };
      }
      // A stop during the wait shows in the next question.
      await wait(retryDelay([error])).catch(() => {});
    }
  }
}
