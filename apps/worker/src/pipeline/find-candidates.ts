import type { CoverageGap } from '../context/change.js';
import type { Bundle, ReviewInput } from '../context/review-input.js';
import type { InferenceClient, Usage } from '../inference/inference-client.js';
import {
  type AdvisoryCandidate,
  CANDIDATE_INSTRUCTIONS,
  CANDIDATE_PROMPT_VERSION,
  candidateAnswer,
  type DefectCandidate,
  type LineRange,
} from './candidate-prompt.js';
import { type BundleDescription, describeBundle } from './describe-bundle.js';

/** Includes the tokens that a model uses to think. */
const MAX_ANSWER_TOKENS = 16_000;

/** Claims about one bundle. None of them is verified, so none may be published yet (FR-VERIFY-001). */
export interface Candidates {
  defects: DefectCandidate[];
  advisories: AdvisoryCandidate[];
  /** How many claims were dropped because they cite code that the model did not see. */
  unsupported: number;
  /** In addition to the gaps of the review input. */
  gaps: CoverageGap[];
  promptVersion: string;
  /** Null if nothing was sent. */
  usage: Usage | null;
}

/** Ask a model what may be wrong with one bundle. A failed request throws, so that the caller can record the gap. */
export async function findCandidates(
  bundle: Bundle,
  input: ReviewInput,
  model: string,
  client: Pick<InferenceClient, 'ask'>,
  signal: AbortSignal,
): Promise<Candidates> {
  const description = describeBundle(bundle, input);
  const result = { gaps: description.gaps, promptVersion: CANDIDATE_PROMPT_VERSION };
  if (description.changed.size === 0) return { ...result, defects: [], advisories: [], unsupported: 0, usage: null };

  const { answer, usage } = await client.ask(
    {
      model,
      instructions: CANDIDATE_INSTRUCTIONS,
      content: description.text,
      answer: candidateAnswer,
      maxTokens: MAX_ANSWER_TOKENS,
    },
    signal,
  );
  const defects = answer.defects.filter(
    (defect) => isSupported(defect, description) && citesRequirement(defect, description),
  );
  const advisories = answer.advisories.filter((advisory) => isSupported(advisory, description));
  const unsupported = answer.defects.length + answer.advisories.length - defects.length - advisories.length;
  return { ...result, defects, advisories, unsupported, usage };
}

/** Check that a claim is about the change, and that all code it cites was shown to the model. */
function isSupported(
  { location, evidence }: DefectCandidate | AdvisoryCandidate,
  description: BundleDescription,
): boolean {
  return (
    description.changed.has(location.path) &&
    evidence.length > 0 &&
    [location, ...evidence].every((range) => wasShown(range, description))
  );
}

/** A conflict with a requirement must say where the requirement is (FR-REVIEW-001). */
function citesRequirement({ category, requirement }: DefectCandidate, description: BundleDescription): boolean {
  return requirement ? wasShown(requirement, description) : category !== 'requirement-mismatch';
}

function wasShown({ path, startLine, endLine }: LineRange, { shown }: BundleDescription): boolean {
  const lines = shown.get(path);
  // Checking both ends is enough to reject invented lines, and also works for ranges across two parts of a diff.
  return lines !== undefined && startLine <= endLine && lines.has(startLine) && lines.has(endLine);
}
