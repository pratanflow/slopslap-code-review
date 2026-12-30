import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import type { InferenceClient } from '../inference/inference-client.js';
import { CANDIDATE_PROMPT_VERSION } from '../pipeline/candidate-prompt.js';
import { DUPLICATE_PROMPT_VERSION } from '../pipeline/find-duplicates.js';
import { VERDICT_PROMPT_VERSION } from '../pipeline/verdict-prompt.js';
import { type Dataset, EvaluationError, type Partition, requireHostedUse } from './dataset.js';
import { reviewCase, type ReviewOptions } from './review-case.js';
import { type CaseResult, type Criteria, type Run, type RunStore, SCORING_RULES } from './run-record.js';

export interface RunRequest {
  dataset: Dataset;
  partition: Partition;
  experimentId: string;
  model: string;
  /** Checks critical and high defects again. Only with candidatesFrom. */
  checkModel?: string | null;
  client: Pick<InferenceClient, 'ask'>;
  criteria: Criteria | null;
  /** Verify the candidates of this run. Without it, the run asks for candidates and reports all of them. */
  candidatesFrom?: string;
  wait?: ReviewOptions['wait'];
  onCase?: (result: CaseResult) => void;
}

/** Review every case of a partition, and save each result at once. Returns how the run ended. */
export async function runDataset(store: RunStore, request: RunRequest, signal: AbortSignal): Promise<Run> {
  const { dataset, partition, experimentId, model, checkModel = null, client, criteria, candidatesFrom, wait, onCase } = request;
  if (partition === 'final' && !criteria) throw new EvaluationError('A final evaluation needs criteria (NFR-AI-001).');
  if (checkModel && !candidatesFrom) throw new EvaluationError('A second model needs candidates to check.');
  const caseIds = dataset.cases.map(({ caseId }) => caseId);
  const candidates = candidatesFrom ? readCandidates(store, candidatesFrom, dataset) : undefined;
  requireHostedUse(dataset);

  const startedAt = new Date();
  const run: Run = {
    runId: `${startedAt.toISOString().slice(0, 19).replaceAll(':', '-')}-${randomBytes(3).toString('hex')}`,
    experimentId,
    status: 'running',
    startedAt: startedAt.toISOString(),
    finishedAt: null,
    candidatesFrom: candidatesFrom ?? null,
    dataset: {
      ...{ version: dataset.version, checksum: dataset.checksum, labelsChecksum: dataset.labelsChecksum },
      ...{ partition, caseIds },
    },
    configuration: {
      verification: candidates ? 'llm' : 'none',
      model,
      checkModel,
      prompts: candidates ? { verification: VERDICT_PROMPT_VERSION, deduplication: DUPLICATE_PROMPT_VERSION } : { candidates: CANDIDATE_PROMPT_VERSION },
      temperature: 'default of the provider',
      seed: 'none',
    },
    criteria,
    scoringRules: SCORING_RULES,
    costBasis: 'US dollars as charged by OpenRouter',
    environment: { ...readRevision(), node: process.version, platform: `${process.platform} ${process.arch}` },
  };
  store.create(run);

  let isComplete = true;
  for (const one of dataset.cases) {
    if (signal.aborted) break;
    const options = { model, checkModel, client, wait, candidates: candidates?.get(one.caseId) };
    const result = await reviewCase(dataset.directory, one, options, signal);
    store.add(run.runId, result);
    onCase?.(result);
    if (result.status === 'failed') isComplete = false;
  }
  const status = isComplete && !signal.aborted ? 'complete' : 'incomplete';
  const finished: Run = { ...run, status, finishedAt: new Date().toISOString() };
  store.finish(finished);
  return finished;
}

/** Both runs must start with the same claims about the same input. */
function readCandidates(
  store: RunStore,
  runId: string,
  { version, checksum, labelsChecksum }: Dataset,
): Map<string, CaseResult> {
  const { run, results } = store.read(runId);
  if (run.configuration.verification !== 'none') throw new EvaluationError(`${runId} did not ask for candidates.`);
  if (run.status !== 'complete')
    throw new EvaluationError(`${runId} is not complete, so its candidates cannot be verified.`);
  // The results could never be compared, so do not pay for them.
  const isSame = run.dataset.version === version && run.dataset.checksum === checksum;
  if (!isSame || run.dataset.labelsChecksum !== labelsChecksum) {
    throw new EvaluationError(`${runId} used another version of the dataset.`);
  }
  return new Map(results.map((result) => [result.caseId, result]));
}

function readRevision(): Pick<Run['environment'], 'revision' | 'hasUncommittedChanges'> {
  const git = (...args: string[]) =>
    execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  try {
    return { revision: git('rev-parse', 'HEAD'), hasUncommittedChanges: git('status', '--porcelain') !== '' };
  } catch {
    return { revision: null, hasUncommittedChanges: null };
  }
}
