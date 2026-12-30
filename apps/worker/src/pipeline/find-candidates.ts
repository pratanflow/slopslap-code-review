import type { CoverageGap } from '@slopslap/backend';
import { isCode, isUnsupportedCode } from '../context/imports.js';
import type { Bundle, ReviewInput } from '../context/review-input.js';
import { CutOffAnswerError, type InferenceClient, UnusableAnswerError } from '../inference/inference-client.js';
import {
  type AdvisoryCandidate,
  CANDIDATE_INSTRUCTIONS,
  CANDIDATE_PROMPT_VERSION,
  candidateAnswer,
  type DefectCandidate,
  FOCUSES,
  SELECTION_INSTRUCTIONS,
  selectionAnswer,
} from './candidate-prompt.js';
import { type BundleDescription, describeBundle, quote } from './describe-bundle.js';
import { wasShown } from './line-range.js';
import { describeOffer, offeredFiles, pickOffered, readMore } from './more-files.js';

/** Includes the tokens that a model uses to think. */
const MAX_ANSWER_TOKENS = 32_000;
const MAX_SELECTION_TOKENS = 8_000;
const MAX_SELECTED_FILES = 5;
/** Keeps the second message below the limit at which some models cost several times as much. */
const MAX_REPORTED = 30;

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
 * Ask a model what may be wrong with one bundle, after it chose what else it must read. If the answer is too long, ask about each half of the files. That
 * happens only once, which limits the cost. A failed request throws, so that the caller can record the gap.
 */
export async function findCandidates(
  bundle: Bundle,
  input: ReviewInput,
  model: string,
  client: Pick<InferenceClient, 'ask'>,
  signal: AbortSignal,
): Promise<Candidates> {
  const selected = await selectFiles(bundle, input, model, client, signal);
  const extended = await readMore(input, selected, signal);
  const find = (part: Bundle) => findInPart(part, extended, selected, model, client, signal);
  let found: Found;
  try {
    found = await find(bundle);
  } catch (error) {
    if (!(error instanceof CutOffAnswerError) || bundle.files.length === 1) throw error;
    found = await findInHalves(bundle, find);
  }
  return { ...found, promptVersion: CANDIDATE_PROMPT_VERSION };
}

/** Let the model choose files that the change does not import, such as a caller. Without an answer, review without them. */
async function selectFiles(
  bundle: Bundle,
  input: ReviewInput,
  model: string,
  client: Pick<InferenceClient, 'ask'>,
  signal: AbortSignal,
): Promise<string[]> {
  const offered = offeredFiles(bundle);
  // The names of callers and interfaces say nothing about a document or a style sheet.
  if (offered.length === 0 || !bundle.files.some(({ path }) => isCode(path))) return [];
  // The change and the names are enough to choose, and cost much less than the full files.
  const sources = new Map([...input.sources].filter(([path]) => bundle.project.includes(path)));
  const { text, changed } = describeBundle({ ...bundle, related: [] }, { ...input, sources });
  if (changed.size === 0) return [];
  try {
    const { answer } = await client.ask(
      {
        model,
        instructions: SELECTION_INSTRUCTIONS,
        content: `${text}\n\n${describeOffer(offered)}`,
        answer: selectionAnswer,
        maxTokens: MAX_SELECTION_TOKENS,
      },
      signal,
    );
    return pickOffered(answer.neededFiles, offered, MAX_SELECTED_FILES);
  } catch (error) {
    if (error instanceof UnusableAnswerError) return [];
    throw error;
  }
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

/**
 * Ask in general, and then about code once for each focus, because one answer rarely covers everything. Each question
 * names what the earlier ones found.
 */
async function findInPart(
  part: Bundle,
  input: ReviewInput,
  selected: string[],
  model: string,
  client: Pick<InferenceClient, 'ask'>,
  signal: AbortSignal,
): Promise<Found> {
  const description = describeBundle(part, input, { selected, isWhole: true });
  const { gaps } = description;
  if (description.changed.size === 0) return { gaps, defects: [], advisories: [], unsupported: 0 };

  // Another look at a document mostly finds remarks about its wording.
  const focuses = part.files.some(({ path }) => isCode(path) || isUnsupportedCode(path)) ? FOCUSES : [];
  const found = { gaps, ...(await findOnce(description, '', focuses.length > 0, model, client, signal)) };
  for (const focus of focuses) {
    const reported = [...found.defects, ...found.advisories];
    const isNew = (claim: Claim) => !reported.some((other) => isSameClaim(claim, other));
    try {
      const next = await findOnce(description, describeFocus(focus, reported), true, model, client, signal);
      found.defects.push(...next.defects.filter(isNew));
      found.advisories.push(...next.advisories.filter(isNew));
      found.unsupported += next.unsupported;
    } catch (error) {
      // The files were reviewed once, so there is no gap.
      if (!(error instanceof UnusableAnswerError)) throw error;
    }
  }
  return found;
}

type Claim = DefectCandidate | AdvisoryCandidate;

/** The claims come from a model that read untrusted code, so they are quoted like paths (NFR-SEC-007). */
function describeFocus(focus: string, claims: Claim[]): string {
  const lines = claims.slice(0, MAX_REPORTED).map(({ location, claim }) => quote({ ...location, claim }));
  const reported = lines.length > 0 ? `\n\n=== Already reported ===\n${lines.join('\n')}` : '';
  return `${reported}\n\n=== Focus ===\n${focus}`;
}

function isSameClaim(a: Claim, b: Claim): boolean {
  return (
    a.category === b.category &&
    a.location.path === b.location.path &&
    a.location.startLine === b.location.startLine &&
    a.location.endLine === b.location.endLine
  );
}

async function findOnce(
  description: BundleDescription,
  /** Follows the description. */
  addition: string,
  /** Whether another question about the same description may follow or came before. */
  isShared: boolean,
  model: string,
  client: Pick<InferenceClient, 'ask'>,
  signal: AbortSignal,
): Promise<Omit<Found, 'gaps'>> {
  const { answer } = await client.ask(
    {
      model,
      instructions: CANDIDATE_INSTRUCTIONS,
      content: description.text + addition,
      ...(isShared && { shared: description.text }),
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
  return { defects, advisories, unsupported };
}

/** Check that a claim is about the change, and that all code it cites was shown to the model. */
function isSupported({ location, evidence }: Claim, description: BundleDescription): boolean {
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
