import type { InferenceFailure } from '@slopslap/backend';
import type { Bundle, ReviewInput } from '../context/review-input.js';
import {
  type InferenceClient,
  InferenceError,
  NoPrivateRouteError,
  TransientInferenceError,
  UnusableAnswerError,
} from '../inference/inference-client.js';
import { findCandidates } from '../pipeline/find-candidates.js';
import { verifyCandidate } from '../pipeline/verify-candidate.js';
import type { ReviewCheckpoints } from './review-checkpoints.js';

const CONCURRENT_BUNDLES = 3;
const CONCURRENT_CHECKS = 3;

/** Where the steps of a review are saved. The evaluation keeps them in memory instead of the database. */
export type ReviewSteps = Pick<
  ReviewCheckpoints,
  | 'keepOnly'
  | 'meter'
  | 'findOpen'
  | 'saveCandidates'
  | 'saveBundleFailure'
  | 'saveFirstVerdict'
  | 'saveVerification'
  | 'saveFindingFailure'
>;

/**
 * Find and verify the candidates of a whole change, and save every step. Work that an earlier attempt finished is
 * not repeated. Returns the failures that may pass, for which a retry is worthwhile. Other failures are saved.
 */
export async function reviewChange(
  input: ReviewInput,
  model: string,
  client: Pick<InferenceClient, 'ask'>,
  checkpoints: ReviewSteps,
  signal: AbortSignal,
): Promise<TransientInferenceError[]> {
  await checkpoints.keepOnly(input.bundles, input.baseSha);
  return runAll(input.bundles, CONCURRENT_BUNDLES, signal, (bundle) =>
    reviewBundle(bundle, input, model, client, checkpoints, signal),
  );
}

async function reviewBundle(
  bundle: Bundle,
  input: ReviewInput,
  model: string,
  client: Pick<InferenceClient, 'ask'>,
  checkpoints: ReviewSteps,
  signal: AbortSignal,
): Promise<TransientInferenceError[]> {
  const reviewer = checkpoints.meter(client, 'candidates');
  const verifier = checkpoints.meter(client, 'verification');
  let findings = await checkpoints.findOpen(bundle, input.baseSha);
  if (!findings) {
    try {
      const candidates = await findCandidates(bundle, input, model, reviewer, signal);
      findings = await checkpoints.saveCandidates(bundle, input, candidates);
    } catch (error) {
      await checkpoints.saveBundleFailure(bundle, input.baseSha, requirePermanent(error));
      return [];
    }
  }

  return runAll(findings, CONCURRENT_CHECKS, signal, async ({ id, candidate, first }) => {
    const progress = { first, saveFirst: checkpoints.saveFirstVerdict.bind(checkpoints, id) };
    try {
      const verification = await verifyCandidate(candidate, bundle, input, model, verifier, progress, signal);
      await checkpoints.saveVerification(id, verification);
    } catch (error) {
      await checkpoints.saveFindingFailure(id, requirePermanent(error));
    }
    return [];
  });
}

/** Classify a failure that would happen again. Throw any other error, because it must not be saved as one. */
function requirePermanent(error: unknown): InferenceFailure {
  if (!(error instanceof InferenceError) || error instanceof TransientInferenceError) throw error;
  if (error instanceof NoPrivateRouteError) return 'unroutable';
  return error instanceof UnusableAnswerError ? 'unusable' : 'rejected';
}

/**
 * Do the work for every item, a few at a time. A transient failure does not stop the others and is returned.
 * Any other error is thrown once the running work has ended.
 */
async function runAll<T>(
  items: T[],
  concurrency: number,
  signal: AbortSignal,
  work: (item: T) => Promise<TransientInferenceError[]>,
): Promise<TransientInferenceError[]> {
  const failures: TransientInferenceError[] = [];
  for (let start = 0; start < items.length; start += concurrency) {
    signal.throwIfAborted();
    const results = await Promise.allSettled(items.slice(start, start + concurrency).map(work));
    signal.throwIfAborted();
    for (const result of results) {
      if (result.status === 'fulfilled') failures.push(...result.value);
      else if (result.reason instanceof TransientInferenceError) failures.push(result.reason);
      else throw result.reason;
    }
  }
  return failures;
}
