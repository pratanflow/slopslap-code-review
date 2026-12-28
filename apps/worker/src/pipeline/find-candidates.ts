import type { CoverageGap } from '@slopslap/backend';
import type { Bundle, ReviewInput } from '../context/review-input.js';
import { CutOffAnswerError, type InferenceClient, UnusableAnswerError } from '../inference/inference-client.js';
import {
  type AdvisoryCandidate,
  CANDIDATE_INSTRUCTIONS,
  CANDIDATE_PROMPT_VERSION,
  candidateAnswer,
  type DefectCandidate,
} from './candidate-prompt.js';
import { type BundleDescription, describeBundle } from './describe-bundle.js';
import { wasShown } from './line-range.js';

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
}

type Found = Omit<Candidates, 'promptVersion'>;

/**
 * Ask a model what may be wrong with one bundle. If the answer is too long, ask about each half of the files. That
 * happens only once, which limits the cost. A failed request throws, so that the caller can record the gap.
 */
export async function findCandidates(
  bundle: Bundle,
  input: ReviewInput,
  model: string,
  client: Pick<InferenceClient, 'ask'>,
  signal: AbortSignal,
): Promise<Candidates> {
  const find = (part: Bundle) => findInPart(part, input, model, client, signal);
  let found: Found;
  try {
    found = await find(bundle);
  } catch (error) {
    if (!(error instanceof CutOffAnswerError) || bundle.files.length === 1) throw error;
    found = await findInHalves(bundle, find);
  }
  return { ...found, promptVersion: CANDIDATE_PROMPT_VERSION };
}

async function findInHalves(bundle: Bundle, find: (part: Bundle) => Promise<Found>): Promise<Found> {
  const middle = Math.ceil(bundle.files.length / 2);
  const halves = [bundle.files.slice(0, middle), bundle.files.slice(middle)];
  const found: Found[] = [];
  const gaps: CoverageGap[] = [];
  let failure: unknown;
  for (const [i, files] of halves.entries()) {
    // The other half stays visible, because the files depend on each other.
    const others = halves[1 - i]!.map(({ path }) => path);
    try {
      found.push(await find({ ...bundle, files, related: [...others, ...bundle.related] }));
    } catch (error) {
      if (!(error instanceof UnusableAnswerError)) throw error;
      failure = error;
      gaps.push(...files.map(({ path }): CoverageGap => ({ reason: 'review-failed', path, cause: 'unusable' })));
    }
  }
  if (found.length === 0) throw failure;
  gaps.unshift(...found.flatMap((part) => part.gaps));
  return {
    defects: found.flatMap(({ defects }) => defects),
    advisories: found.flatMap(({ advisories }) => advisories),
    unsupported: found.reduce((sum, { unsupported }) => sum + unsupported, 0),
    // Both halves can leave out the same file.
    gaps: [...new Map(gaps.map((gap) => [JSON.stringify(gap), gap])).values()],
  };
}

async function findInPart(
  part: Bundle,
  input: ReviewInput,
  model: string,
  client: Pick<InferenceClient, 'ask'>,
  signal: AbortSignal,
): Promise<Found> {
  const description = describeBundle(part, input);
  const { gaps } = description;
  if (description.changed.size === 0) return { gaps, defects: [], advisories: [], unsupported: 0 };

  const { answer } = await client.ask(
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
  return { gaps, defects, advisories, unsupported };
}

/** Check that a claim is about the change, and that all code it cites was shown to the model. */
function isSupported(
  { location, evidence }: DefectCandidate | AdvisoryCandidate,
  description: BundleDescription,
): boolean {
  return (
    description.changed.has(location.path) &&
    evidence.length > 0 &&
    [location, ...evidence].every((range) => wasShown(range, description.shown))
  );
}

/** A conflict with a requirement must say where the requirement is (FR-REVIEW-001). */
function citesRequirement({ category, requirement }: DefectCandidate, description: BundleDescription): boolean {
  return requirement ? wasShown(requirement, description.shown) : category !== 'requirement-mismatch';
}
