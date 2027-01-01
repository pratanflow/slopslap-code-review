import type { FoundPlace } from '../context/find-name.js';
import type { Bundle, ReviewInput } from '../context/review-input.js';
import {
  type InferenceClient,
  InferenceError,
  type TransientInferenceError,
  UnusableAnswerError,
} from '../inference/inference-client.js';
import type { AdvisoryCandidate, DefectCandidate } from './candidate-prompt.js';
import { type BundleDescription, describeBundle, quote } from './describe-bundle.js';
import { type Evidence, wasShown } from './line-range.js';
import { describeOffer, offeredFiles, pickOffered, readMore } from './more-files.js';
import { runAll } from './run-all.js';
import {
  applyChecks,
  type DefectChecks,
  VERDICT_INSTRUCTIONS,
  VERDICT_PROMPT_VERSION,
  type VerdictAnswer,
  verdictsAnswer,
} from './verdict-prompt.js';

/** The code is most of a request, so one request checks several claims about it. With more, a model judges less carefully. */
const MAX_GROUP_CLAIMS = 8;
const CONCURRENT_GROUPS = 3;
/** Includes the tokens that a model uses to think. */
const MAX_ANSWER_TOKENS = 8_000;
const MAX_ANSWER_TOKENS_PER_FURTHER_CLAIM = 3_000;
/** How many more files the second assessment may read for one claim. */
const MAX_EXTRA_FILES = 3;
/** How many names the program looks up for one claim. */
const MAX_NAMES = 3;
/** Claims share a second assessment only up to this length of further files, so that they do not push out each other's. */
const MAX_EXTRA_CHARACTERS = 60_000;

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
  /** Why a defect counts or not. Null for an advisory, and if an earlier attempt decided. */
  checks: DefectChecks | null;
}

/** A claim whose checks are not finished. */
export interface OpenClaim {
  id: string;
  candidate: DefectCandidate | AdvisoryCandidate;
  /** The answer of an earlier attempt, if it was uncertain. A retry continues after it (NFR-REL-006). */
  first: VerdictAnswer | null;
}

/** Saves each result as soon as it is known, so that a retry does not repeat it. */
export interface VerificationSteps {
  saveFirst(id: string, answer: VerdictAnswer): Promise<void>;
  saveResult(id: string, verification: Verification): Promise<void>;
  /** The first assessment failed, which says nothing about the claim. Throw the error if a retry can help. */
  saveFailure(id: string, error: unknown): Promise<void>;
}

type Checked = VerdictAnswer & {
  checks: DefectChecks | null;
  /** The model confirmed a defect but left out why, so the verdict cannot be trusted yet. */
  isIncomplete?: boolean;
};

/** An uncertain claim, and the further files that could settle it. */
interface Unsettled {
  claim: OpenClaim;
  first: Checked;
  needed: string[];
}

/**
 * Compare the claims about one bundle with its code, several at a time, and those that stay uncertain once more with
 * further files. Every claim gets its own verdict. Returns the failures that may pass.
 *
 * If there is a second model, it assesses each critical or high defect again that the first assessment did not refute.
 * It sees only the code that the claims cite, because it usually costs many times as much.
 */
export async function verifyCandidates(
  claims: OpenClaim[],
  bundle: Bundle,
  input: ReviewInput,
  model: string,
  client: Pick<InferenceClient, 'ask'>,
  steps: VerificationSteps,
  signal: AbortSignal,
  checkModel: string | null = null,
): Promise<TransientInferenceError[]> {
  if (claims.length === 0) return [];
  // The claims can rest on files that the model chose while it looked for defects. Every request shows the same ones, so
  // that they all start with the same text.
  const cited = pickOffered(
    claims.flatMap(({ candidate }) => candidate.evidence.map(({ path }) => path)),
    offeredFiles(bundle),
    Infinity,
  );
  const known = await readMore(input, cited, signal);
  // An excerpt could leave out what a claim is about.
  const lines = claims.flatMap(({ candidate }) => [candidate.location, ...candidate.evidence]);
  const base = describeBundle(bundle, known, { selected: cited, cited: lines });
  // A check can ask for the whole of a shortened file. That comes first, because it is known to matter.
  const offered = [...base.shortened, ...offeredFiles(bundle).filter((path) => !cited.includes(path))];

  /** Ask about a group, and return the verdicts by claim. The model can leave out some of them. */
  async function assess(group: OpenClaim[], description: BundleDescription, files: string[], asked: string) {
    const { answer, usage } = await client.ask(
      {
        model: asked,
        instructions: VERDICT_INSTRUCTIONS,
        content: describeClaims(group, description, files),
        // A second assessment only adds files at the end, unless they change what is listed as missing.
        ...(description.text.startsWith(base.text) && { shared: base.text }),
        answer: verdictsAnswer,
        maxTokens: MAX_ANSWER_TOKENS + (group.length - 1) * MAX_ANSWER_TOKENS_PER_FURTHER_CLAIM,
      },
      signal,
    );
    const verdicts = new Map<OpenClaim, Checked>();
    for (const { number, path: _, before: __, after: ___, trigger, origin, harm, priority, ...verdict } of answer.verdicts) {
      const claim = group[number - 1];
      if (!claim || verdicts.has(claim)) continue;
      const checks = 'severity' in claim.candidate ? { trigger, origin, harm, priority } : null;
      const checked = checks ? applyChecks(verdict, checks) : verdict;
      const isIncomplete = verdict.verdict === 'valid' && checks !== null && Object.values(checks).includes(null);
      verdicts.set(claim, { ...requireEvidence(checked, description), checks, isIncomplete });
    }
    if (verdicts.size === 0) throw new UnusableAnswerError(usage);
    return verdicts;
  }

  /**
   * Assess a group. Ask alone about each claim that got no usable or only an incomplete verdict, so that it does not
   * suffer from the others. This happens once. An incomplete verdict counts if the next answer is no better.
   */
  async function assessAll(
    group: OpenClaim[],
    description: BundleDescription,
    files: string[],
    asked: string,
    settle: (claim: OpenClaim, result: Checked | { error: unknown }) => Promise<void>,
    incomplete?: Checked,
  ): Promise<void> {
    let verdicts = new Map<OpenClaim, Checked>();
    try {
      verdicts = await assess(group, description, files, asked);
    } catch (error) {
      if (error instanceof UnusableAnswerError && incomplete) return settle(group[0]!, incomplete);
      if (!(error instanceof UnusableAnswerError) || group.length === 1) {
        for (const claim of group) await settle(claim, { error });
        return;
      }
    }
    const isDone = (verdict?: Checked) => verdict !== undefined && (!verdict.isIncomplete || incomplete !== undefined);
    for (const [claim, verdict] of verdicts) if (isDone(verdict)) await settle(claim, verdict);
    for (const claim of group) {
      const verdict = verdicts.get(claim);
      if (!isDone(verdict)) await assessAll([claim], description, files, asked, settle, verdict);
    }
  }

  const unsettled: Unsettled[] = [];
  const found: FoundPlace[] = [];
  const isNew = ({ path, startLine }: FoundPlace) => !base.shown.get(path)?.has(startLine);
  /** Look up the names that a claim depends on. A search is more reliable than a guess from a file name. */
  async function lookUp(names: string[]): Promise<string[]> {
    const results: string[][] = [];
    for (const name of [...new Set(names)].slice(0, MAX_NAMES)) {
      const places = (await input.findName(name, bundle, signal)).filter(isNew);
      found.push(...places);
      results.push([...new Set(places.map(({ path }) => path))]);
    }
    // The best file for each name comes before the second one for any.
    const longest = Math.max(0, ...results.map(({ length }) => length));
    return Array.from({ length: longest }, (_, i) => results.flatMap((paths) => paths[i] ?? [])).flat();
  }
  const needsSecondModel = ({ candidate }: OpenClaim, { verdict }: Checked) =>
    checkModel !== null &&
    verdict !== 'invalid' &&
    'severity' in candidate &&
    (candidate.severity === 'critical' || candidate.severity === 'high');
  /** Finish a claim after its first assessment, or note which files it needs. */
  async function continueWith(claim: OpenClaim, first: Checked): Promise<void> {
    const isOpen = first.verdict === 'uncertain';
    const located = isOpen ? await lookUp(first.neededNames) : [];
    const picked = isOpen ? pickOffered(first.neededFiles, offered, MAX_EXTRA_FILES) : [];
    const needed = [...new Set([...located, ...picked])].slice(0, MAX_EXTRA_FILES);
    if (needed.length > 0 || needsSecondModel(claim, first)) unsettled.push({ claim, first, needed });
    else await steps.saveResult(claim.id, conclude(claim, first, 1));
  }

  for (const claim of claims) if (claim.first) await continueWith(claim, { ...claim.first, checks: null });
  const groups = groupByNumber(claims.filter(({ first }) => !first));
  const assessFirst = async (group: OpenClaim[]) => {
    await assessAll(group, base, offered, model, async (claim, result) => {
      if ('error' in result) return steps.saveFailure(claim.id, result.error);
      const { checks: _, isIncomplete: __, ...answer } = result;
      if (answer.verdict === 'uncertain' || needsSecondModel(claim, result)) await steps.saveFirst(claim.id, answer);
      await continueWith(claim, result);
    });
    return [];
  };
  // A provider can reuse the shared text only after it answered one request, so the others wait for the first.
  const failures = [
    ...(await runAll(groups.slice(0, 1), 1, signal, assessFirst)),
    ...(await runAll(groups.slice(1), CONCURRENT_GROUPS, signal, assessFirst)),
  ];
  if (unsettled.length === 0) return failures;

  /** Show only the files that the claims of a group are about, and long ones as excerpts. */
  function describeCited(group: Unsettled[], requested: string[]): BundleDescription {
    const ranges = group.flatMap(({ claim: { candidate }, first }) => [candidate.location, ...candidate.evidence, ...first.evidence]);
    const paths = new Set(ranges.map(({ path }) => path));
    const isCited = (path: string) => paths.has(path);
    const files = bundle.files.filter(({ path }) => isCited(path));
    const narrow = {
      ...{ ...bundle, files, project: bundle.project.filter(isCited) },
      related: bundle.related.filter((path) => isCited(path) && !requested.includes(path)),
    };
    const isOther = (path: string) => !files.some((file) => file.path === path);
    const selected = [...new Set([...cited.filter(isCited), ...requested])].filter(isOther);
    return describeBundle(narrow, extended, { selected, cited: [...ranges, ...found] });
  }

  /** A file that the model chose by its path is shown as a whole. */
  const chosen = new Set(unsettled.flatMap(({ first }) => first.neededFiles));
  const placesIn = (paths: string[]) => found.filter(({ path }) => paths.includes(path) && !chosen.has(path));
  const extended = await readMore(known, [...new Set(unsettled.flatMap(({ needed }) => needed))], signal);
  const assessAgain = async ({ group, second }: { group: Unsettled[]; second: string | null }) => {
    const needed = [...new Set(group.flatMap((one) => one.needed))];
    // The needed files come last, so they cannot push out code that the first assessment saw.
    const description = second
      ? describeCited(group, needed)
      : describeBundle(bundle, extended, { selected: cited, requested: needed, found: placesIn(needed), cited: lines });
    const firsts = new Map(group.map(({ claim, first }) => [claim, first]));
    const countLines = ({ shown }: BundleDescription, path: string) => shown.get(path)?.size ?? 0;
    const ready: OpenClaim[] = [];
    for (const { claim, first, needed } of group) {
      // Asking again about the same code would only repeat the first assessment.
      if (second || needed.some((path) => countLines(description, path) > countLines(base, path))) ready.push(claim);
      else await steps.saveResult(claim.id, conclude(claim, first, 1));
    }
    if (ready.length === 0) return [];
    await assessAll(ready, description, [], second ?? model, async (claim, result) => {
      if ('error' in result) {
        signal.throwIfAborted();
        if (!(result.error instanceof InferenceError)) throw result.error;
      }
      await steps.saveResult(claim.id, conclude(claim, 'error' in result ? firsts.get(claim)! : result, 2));
    });
    return [];
  };
  const isForSecond = ({ claim, first }: Unsettled) => needsSecondModel(claim, first);
  const again = [
    ...groupBySize(unsettled.filter(isForSecond), extended).map((group) => ({ group, second: checkModel })),
    ...groupBySize(unsettled.filter((one) => !isForSecond(one)), extended).map((group) => ({ group, second: null })),
  ];
  failures.push(...(await runAll(again, CONCURRENT_GROUPS, signal, assessAgain)));
  return failures;
}

function groupByNumber(claims: OpenClaim[]): OpenClaim[][] {
  const groups: OpenClaim[][] = [];
  for (let start = 0; start < claims.length; start += MAX_GROUP_CLAIMS) {
    groups.push(claims.slice(start, start + MAX_GROUP_CLAIMS));
  }
  return groups;
}

/** Group claims whose further files fit into one request together. A claim that needs too much gets its own request. */
function groupBySize(claims: Unsettled[], { sources }: ReviewInput): Unsettled[][] {
  const sizeOf = (group: Unsettled[]) =>
    [...new Set(group.flatMap(({ needed }) => needed))].reduce((sum, path) => sum + (sources.get(path)?.length ?? 0), 0);
  const groups: Unsettled[][] = [];
  for (const claim of claims) {
    const group = groups.find((one) => one.length < MAX_GROUP_CLAIMS && sizeOf([...one, claim]) <= MAX_EXTRA_CHARACTERS);
    if (group) group.push(claim);
    else groups.push([claim]);
  }
  return groups;
}

function conclude({ candidate }: OpenClaim, { verdict, evidence, question, checks }: Checked, assessments: 1 | 2): Verification {
  const isOpen = verdict === 'uncertain';
  const isRare = checks?.trigger === 'unlikely' && 'trigger' in candidate;
  const fallback = isRare ? `Is this likely enough to matter? ${candidate.trigger}` : `Is this true? ${candidate.claim}`;
  return {
    outcome: isOpen ? 'unresolved' : verdict,
    evidence,
    question: isOpen ? question || candidate.openQuestion || fallback : null,
    assessments,
    promptVersion: VERDICT_PROMPT_VERSION,
    checks,
  };
}

function describeClaims(group: OpenClaim[], { text }: BundleDescription, files: string[]): string {
  const claims = group.map(({ candidate }, i) => {
    // The severity must not influence the verdict (FR-VERIFY-001).
    const { severity, ...claim } = 'severity' in candidate ? candidate : { ...candidate, severity: undefined };
    return quote({ number: i + 1, type: severity ? 'defect' : 'advisory', ...claim });
  });
  const sections = [text];
  if (files.length > 0) sections.push(describeOffer(files));
  sections.push(`=== Claims to check ===\n${claims.join('\n')}`);
  return sections.join('\n\n');
}

/** Without code that the model saw, a verdict is only an opinion. Treat it as uncertain. */
function requireEvidence(answer: VerdictAnswer, { shown }: BundleDescription): VerdictAnswer {
  const evidence = answer.evidence.filter((range) => wasShown(range, shown));
  return { ...answer, evidence, verdict: evidence.length > 0 ? answer.verdict : 'uncertain' };
}
