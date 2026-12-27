import type { ReviewInput } from '../context/review-input.js';
import { type InferenceClient, InferenceError, TransientInferenceError } from '../inference/inference-client.js';
import { matchClaim } from '../pipeline/match-claim.js';
import type { ReviewCheckpoints } from './review-checkpoints.js';

/**
 * Keep the findings dismissed that a person already dismissed in an earlier review of the pull request
 * (FR-FEEDBACK-002). This needs the same code around the finding and the same claim. In doubt, the finding stays
 * active, as its checks decided. Returns the failures that may pass, for which a retry is worthwhile.
 */
export async function carryDismissals(
  input: ReviewInput,
  model: string,
  client: Pick<InferenceClient, 'ask'>,
  checkpoints: ReviewCheckpoints,
  signal: AbortSignal,
): Promise<TransientInferenceError[]> {
  const failures: TransientInferenceError[] = [];
  const matcher = checkpoints.meter(client, 'comparison');
  const dismissed = await checkpoints.findDismissed(input);
  // One after another, because each dismissal stands for one finding.
  for (const { id, kind, contextHash, candidate } of dismissed.length > 0 ? await checkpoints.findActive(input) : []) {
    signal.throwIfAborted();
    const options = dismissed.filter(
      (one) =>
        one.contextHash === contextHash &&
        one.kind === kind &&
        one.candidate.location.path === candidate.location.path,
    );
    if (options.length === 0) continue;
    try {
      const claims = options.map((one) => one.candidate);
      const index = await matchClaim(candidate, claims, model, matcher, signal);
      if (index === null) continue;
      const match = options[index]!;
      await checkpoints.carryDismissal(match.id, id);
      dismissed.splice(dismissed.indexOf(match), 1);
    } catch (error) {
      if (error instanceof TransientInferenceError) failures.push(error);
      // Without an answer, the finding stays active.
      else if (!(error instanceof InferenceError)) throw error;
    }
  }
  return failures;
}
