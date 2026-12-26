import type { Bundle, ReviewInput } from '../context/review-input.js';
import { type InferenceClient, InferenceError } from '../inference/inference-client.js';
import { findCandidates } from '../pipeline/find-candidates.js';
import { verifyCandidate } from '../pipeline/verify-candidate.js';
import type { ReviewCheckpoints } from './review-checkpoints.js';

const CONCURRENT_BUNDLES = 3;
const CONCURRENT_CHECKS = 3;

/** A bundle that has no candidates yet, or some that are not verified. */
export interface UnfinishedBundle {
  bundle: Bundle;
  error: InferenceError;
}

/**
 * Find and verify the candidates of a whole change, and save every step. Work that an earlier attempt saved is
 * not repeated. Returns the bundles that a model could not finish. The results of the others are kept.
 */
export async function reviewChange(
  input: ReviewInput,
  model: string,
  client: Pick<InferenceClient, 'ask'>,
  checkpoints: ReviewCheckpoints,
  signal: AbortSignal,
): Promise<UnfinishedBundle[]> {
  await checkpoints.keepOnly(input.bundles, input.baseSha);
  const errors = await runAll(input.bundles, CONCURRENT_BUNDLES, signal, (bundle) =>
    reviewBundle(bundle, input, model, client, checkpoints, signal),
  );
  return input.bundles.flatMap((bundle, i) => (errors[i] ? [{ bundle, error: errors[i] }] : []));
}

async function reviewBundle(
  bundle: Bundle,
  input: ReviewInput,
  model: string,
  client: Pick<InferenceClient, 'ask'>,
  checkpoints: ReviewCheckpoints,
  signal: AbortSignal,
): Promise<void> {
  const reviewer = checkpoints.meter(client, 'candidates');
  const verifier = checkpoints.meter(client, 'verification');
  const findings =
    (await checkpoints.findOpen(bundle, input.baseSha)) ??
    (await checkpoints.saveCandidates(
      bundle,
      input.baseSha,
      await findCandidates(bundle, input, model, reviewer, signal),
    ));

  const errors = await runAll(findings, CONCURRENT_CHECKS, signal, async ({ id, candidate, first }) => {
    const progress = { first, saveFirst: checkpoints.saveFirstVerdict.bind(checkpoints, id) };
    const verification = await verifyCandidate(candidate, bundle, input, model, verifier, progress, signal);
    await checkpoints.saveVerification(id, verification);
  });
  const error = errors.find((failure) => failure !== undefined);
  if (error) throw error;
}

/**
 * Do the work for every item, a few at a time. A failed request does not stop the others, and its error is
 * returned at the position of the item. Any other error is thrown once the running work has ended.
 */
async function runAll<T>(
  items: T[],
  concurrency: number,
  signal: AbortSignal,
  work: (item: T) => Promise<void>,
): Promise<(InferenceError | undefined)[]> {
  const errors: (InferenceError | undefined)[] = [];
  for (let start = 0; start < items.length; start += concurrency) {
    signal.throwIfAborted();
    const results = await Promise.allSettled(items.slice(start, start + concurrency).map(work));
    signal.throwIfAborted();
    for (const result of results) {
      if (result.status === 'fulfilled') errors.push(undefined);
      else if (result.reason instanceof InferenceError) errors.push(result.reason);
      else throw result.reason;
    }
  }
  return errors;
}
