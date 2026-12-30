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
import { findDuplicates } from '../pipeline/find-duplicates.js';
import { runAll } from '../pipeline/run-all.js';
import { verifyCandidates } from '../pipeline/verify-candidates.js';
import type { ReviewCheckpoints } from './review-checkpoints.js';

const CONCURRENT_BUNDLES = 3;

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
  | 'findReported'
  | 'saveDuplicates'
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
  checkModel: string | null = null,
): Promise<TransientInferenceError[]> {
  await checkpoints.keepOnly(input.bundles, input.baseSha);
  return runAll(input.bundles, CONCURRENT_BUNDLES, signal, (bundle) =>
    reviewBundle(bundle, input, model, client, checkpoints, signal, checkModel),
  );
}

/**
 * Bundles are reviewed apart from each other, so two of them can report the same problem. Show it only once. A finding
 * that repeats a dismissed one counts as dismissed, too. Returns the failures that may pass.
 */
export async function joinDuplicates(
  model: string,
  client: Pick<InferenceClient, 'ask'>,
  checkpoints: ReviewSteps,
  signal: AbortSignal,
): Promise<TransientInferenceError[]> {
  const claims = await checkpoints.findReported();
  try {
    const duplicates = await findDuplicates(claims, model, checkpoints.meter(client, 'deduplication'), signal);
    if (duplicates.length > 0) await checkpoints.saveDuplicates(duplicates);
  } catch (error) {
    if (error instanceof TransientInferenceError) return [error];
    // Without an answer, the report shows both.
    if (!(error instanceof InferenceError)) throw error;
  }
  return [];
}

async function reviewBundle(
  bundle: Bundle,
  input: ReviewInput,
  model: string,
  client: Pick<InferenceClient, 'ask'>,
  checkpoints: ReviewSteps,
  signal: AbortSignal,
  checkModel: string | null,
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

  return verifyCandidates(
    findings,
    bundle,
    input,
    model,
    verifier,
    {
      saveFirst: (id, answer) => checkpoints.saveFirstVerdict(id, answer),
      saveResult: (id, verification) => checkpoints.saveVerification(id, verification),
      saveFailure: (id, error) => checkpoints.saveFindingFailure(id, requirePermanent(error)),
    },
    signal,
    checkModel,
  );
}

/** Classify a failure that would happen again. Throw any other error, because it must not be saved as one. */
function requirePermanent(error: unknown): InferenceFailure {
  if (!(error instanceof InferenceError) || error instanceof TransientInferenceError) throw error;
  if (error instanceof NoPrivateRouteError) return 'unroutable';
  return error instanceof UnusableAnswerError ? 'unusable' : 'rejected';
}
