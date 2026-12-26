import { GitHubUnavailableError } from '@slopslap/backend';
import type { Bundle, ReviewInput } from '../context/review-input.js';
import { type InferenceClient, InferenceError } from '../inference/inference-client.js';
import type { AdvisoryCandidate, DefectCandidate } from './candidate-prompt.js';
import { type BundleDescription, describeBundle, quote } from './describe-bundle.js';
import { type Evidence, wasShown } from './line-range.js';
import { VERDICT_INSTRUCTIONS, VERDICT_PROMPT_VERSION, type VerdictAnswer, verdictAnswer } from './verdict-prompt.js';

/** Includes the tokens that a model uses to think. */
const MAX_ANSWER_TOKENS = 8_000;
/** How many more files the second assessment may read. */
const MAX_EXTRA_FILES = 3;
const MAX_OFFERED_FILES = 50;

/** What the checks of one candidate concluded. The candidate itself never changes, so it keeps its category. */
export interface Verification {
  /** Report "valid" as it is, suppress "invalid", and show "unresolved" under Needs Human Verification. */
  outcome: 'valid' | 'invalid' | 'unresolved';
  /** The code that decided the outcome, or what is known so far. */
  evidence: Evidence[];
  /** What a person must find out. Only for an unresolved candidate. */
  question: string | null;
  /** How many assessments were started. At most two per review (FR-VERIFY-002). */
  assessments: 1 | 2;
  promptVersion: string;
}

/** Lets a retry continue after the first assessment instead of repeating it (NFR-REL-006). */
export interface VerificationProgress {
  /** The answer of an earlier attempt, if it was uncertain. */
  first: VerdictAnswer | null;
  saveFirst(answer: VerdictAnswer): Promise<void>;
}

/**
 * Compare a claim with the code, and once more with further files if the first look was not enough.
 * If the first assessment fails it throws, because that says nothing about the claim (FR-VERIFY-001).
 */
export async function verifyCandidate(
  candidate: DefectCandidate | AdvisoryCandidate,
  bundle: Bundle,
  input: ReviewInput,
  model: string,
  client: Pick<InferenceClient, 'ask'>,
  progress: VerificationProgress,
  signal: AbortSignal,
): Promise<Verification> {
  const offered = bundle.available.slice(0, MAX_OFFERED_FILES);

  async function assess(description: BundleDescription, files: string[]): Promise<VerdictAnswer> {
    const { answer } = await client.ask(
      {
        model,
        instructions: VERDICT_INSTRUCTIONS,
        content: describeClaim(candidate, description, files),
        answer: verdictAnswer,
        maxTokens: MAX_ANSWER_TOKENS,
      },
      signal,
    );
    return requireEvidence(answer, description);
  }

  function conclude({ verdict, evidence, question }: VerdictAnswer, assessments: 1 | 2): Verification {
    const isOpen = verdict === 'uncertain';
    return {
      outcome: isOpen ? 'unresolved' : verdict,
      evidence,
      question: isOpen ? question || candidate.openQuestion || `Is this true? ${candidate.claim}` : null,
      assessments,
      promptVersion: VERDICT_PROMPT_VERSION,
    };
  }

  const first = progress.first ?? (await assess(describeBundle(bundle, input), offered));
  if (first.verdict !== 'uncertain') return conclude(first, 1);
  if (!progress.first) await progress.saveFirst(first);

  const needed = [...new Set(first.neededFiles)].filter((path) => offered.includes(path)).slice(0, MAX_EXTRA_FILES);
  const description = await describeWithMore(bundle, input, needed, signal);
  // Asking again about the same code would only repeat the first assessment.
  if (!description) return conclude(first, 1);

  try {
    return conclude(await assess(description, []), 2);
  } catch (error) {
    signal.throwIfAborted();
    if (!(error instanceof InferenceError)) throw error;
    return conclude(first, 2);
  }
}

/** Describe the bundle together with further files, or return undefined if none of them could be added. */
async function describeWithMore(
  bundle: Bundle,
  input: ReviewInput,
  paths: string[],
  signal: AbortSignal,
): Promise<BundleDescription | undefined> {
  const sources = new Map(input.sources);
  const reads = await Promise.allSettled(paths.map((path) => input.readAvailable(path)));
  for (const [i, read] of reads.entries()) {
    if (read.status === 'fulfilled') sources.set(paths[i]!, read.value);
    // The other files can still help.
    else if (!(read.reason instanceof GitHubUnavailableError)) throw read.reason;
  }
  signal.throwIfAborted();
  // They come last, so they cannot push out code that the first assessment saw.
  const description = describeBundle({ ...bundle, related: [...bundle.related, ...paths] }, { ...input, sources });
  return paths.some((path) => description.shown.has(path)) ? description : undefined;
}

function describeClaim(
  candidate: DefectCandidate | AdvisoryCandidate,
  { text }: BundleDescription,
  files: string[],
): string {
  // The severity must not influence the verdict (FR-VERIFY-001).
  const { severity, ...claim } = 'severity' in candidate ? candidate : { ...candidate, severity: undefined };
  const sections = [text];
  if (files.length > 0) sections.push(`=== Files you can ask for ===\n${files.map(quote).join('\n')}`);
  sections.push(`=== Claim to check ===\n${quote({ type: severity ? 'defect' : 'advisory', ...claim })}`);
  return sections.join('\n\n');
}

/** Without code that the model saw, a verdict is only an opinion. Treat it as uncertain. */
function requireEvidence(answer: VerdictAnswer, { shown }: BundleDescription): VerdictAnswer {
  const evidence = answer.evidence.filter((range) => wasShown(range, shown));
  return { ...answer, evidence, verdict: evidence.length > 0 ? answer.verdict : 'uncertain' };
}
