import { setTimeout } from 'node:timers/promises';
import type { InferenceFailure } from '@slopslap/backend';
import { describeChange } from '../context/change.js';
import { lintChange } from '../context/lint.js';
import { type Bundle, collectInput, type ReviewInput } from '../context/review-input.js';
import {
  type InferenceClient,
  type TransientInferenceError,
  UnusableAnswerError,
  type Usage,
} from '../inference/inference-client.js';
import type { Candidates } from '../pipeline/find-candidates.js';
import type { Duplicate, ReportedClaim } from '../pipeline/find-duplicates.js';
import type { VerdictAnswer } from '../pipeline/verdict-prompt.js';
import type { OpenClaim, Verification } from '../pipeline/verify-candidates.js';
import { type Coverage, measureCoverage } from '../reviews/coverage.js';
import { joinDuplicates, reviewChange, type ReviewSteps } from '../reviews/review-change.js';
import { keyOf } from '../reviews/review-checkpoints.js';
import { type EvaluationCase, openWorkspace } from './dataset.js';
import type { CaseResult, RecordedFinding } from './run-record.js';

/** As often as the worker tries a review. */
export const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 10 * 1000;
const MAX_RETRY_DELAY_MS = 60 * 1000;

export function retryDelay(failures: TransientInferenceError[]): number {
  const delay = Math.max(RETRY_DELAY_MS, ...failures.map(({ retryAfterMs }) => retryAfterMs));
  return Math.min(delay, MAX_RETRY_DELAY_MS);
}

export interface ReviewOptions {
  model: string;
  client: Pick<InferenceClient, 'ask'>;
  /** The candidates of an earlier run, to verify them. Without it, the review asks for candidates and stops there. */
  candidates?: CaseResult;
  checkModel?: string | null;
  wait?: (ms: number) => Promise<unknown>;
}

/**
 * Review one case with the code of the worker, but keep the result in memory. An error only fails this case, and
 * its result keeps what was paid for.
 */
export async function reviewCase(
  directory: string,
  { caseId, baseSha, headSha }: EvaluationCase,
  { model, checkModel, client, candidates, wait = (ms) => setTimeout(ms, undefined, { signal }) }: ReviewOptions,
  signal: AbortSignal,
): Promise<CaseResult> {
  const start = performance.now();
  const steps = new StepsInMemory(caseId, candidates);
  let input: ReviewInput | undefined;
  let interruption: string | null = null;
  let retries = 0;
  try {
    const { files, revision } = openWorkspace(directory, caseId);
    input = await collectInput(describeChange({ baseSha, headSha, files }), revision, signal);
    input.notes.push(...(await lintChange(input, signal)));
    for (; ; retries++) {
      const failures = await reviewChange(input, model, client, steps, signal, checkModel);
      // Without a check, the claims are only the input of a later run.
      if (failures.length === 0 && candidates) failures.push(...(await joinDuplicates(model, client, steps, signal)));
      if (failures.length === 0) break;
      if (retries + 1 === MAX_ATTEMPTS) {
        interruption = 'inferenceUnavailable';
        break;
      }
      await wait(retryDelay(failures));
      signal.throwIfAborted();
    }
  } catch (error) {
    interruption = signal.aborted ? 'stopped' : String(error);
  }
  const result = steps.finish(input, interruption);
  return { caseId, ...result, retries, seconds: Math.round(performance.now() - start) / 1000 };
}

interface SavedBundle {
  bundle: Bundle;
  gaps: Candidates['gaps'];
  failure: InferenceFailure | null;
}

/** Does what ReviewCheckpoints does in the database. A retry continues with what is here. */
class StepsInMemory implements ReviewSteps {
  private readonly usage: CaseResult['usage'] = [];
  private readonly bundles = new Map<string, SavedBundle>();
  private readonly findings: RecordedFinding[];
  private readonly failures = new Map<string, InferenceFailure>();
  private unsupported: number;

  constructor(
    private readonly caseId: string,
    private readonly candidates: CaseResult | undefined,
  ) {
    this.findings = (candidates?.findings ?? []).map((finding) => ({ ...finding, outcome: null, firstVerdict: null, checks: null, duplicateOf: null }));
    this.unsupported = candidates?.unsupported ?? 0;
  }

  async keepOnly(): Promise<void> {}

  meter(client: Pick<InferenceClient, 'ask'>, stage: 'candidates' | 'verification' | 'deduplication'): Pick<InferenceClient, 'ask'> {
    const save = (usage: Usage) => this.usage.push({ stage, ...usage });
    return {
      async ask(question, signal) {
        try {
          const result = await client.ask(question, signal);
          save(result.usage);
          return result;
        } catch (error) {
          if (error instanceof UnusableAnswerError) save(error.usage);
          throw error;
        }
      },
    };
  }

  async findOpen(bundle: Bundle, baseSha: string): Promise<OpenClaim[] | undefined> {
    const key = keyOf(bundle, baseSha);
    if (this.candidates) this.bundles.set(key, { bundle, gaps: [], failure: null });
    if (!this.bundles.has(key)) return undefined;
    // Without a check, a bundle is finished as soon as its candidates are known.
    if (!this.candidates) return [];
    return this.findings
      .filter((finding) => finding.bundle === key && finding.outcome === null && !this.failures.has(finding.findingId))
      .map(({ findingId, candidate }) => ({
        id: findingId,
        candidate,
        first: null,
      }));
  }

  async saveCandidates(bundle: Bundle, { baseSha }: ReviewInput, found: Candidates): Promise<OpenClaim[]> {
    const key = keyOf(bundle, baseSha);
    this.bundles.set(key, { bundle, gaps: found.gaps, failure: null });
    this.unsupported += found.unsupported;
    const add = (claim: Pick<RecordedFinding, 'kind' | 'candidate'>, position: number) =>
      this.findings.push({
        ...(claim as Extract<RecordedFinding, { kind: 'defect' }>),
        ...{ findingId: `${this.caseId}/${key.slice(0, 8)}/${position}`, bundle: key },
        ...{ outcome: 'unverified', evidence: claim.candidate.evidence, question: null, assessments: 0, firstVerdict: null, checks: null, duplicateOf: null },
      });
    const claims = [
      ...found.defects.map((candidate) => ({ kind: 'defect' as const, candidate })),
      ...found.advisories.map((candidate) => ({ kind: 'advisory' as const, candidate })),
    ];
    claims.forEach(add);
    return [];
  }

  async saveBundleFailure(bundle: Bundle, baseSha: string, failure: InferenceFailure): Promise<void> {
    this.bundles.set(keyOf(bundle, baseSha), { bundle, gaps: [], failure });
  }

  async saveFindingFailure(findingId: string, failure: InferenceFailure): Promise<void> {
    this.failures.set(findingId, failure);
  }

  /** Shows what a second assessment changed. */
  async saveFirstVerdict(findingId: string, { verdict }: VerdictAnswer): Promise<void> {
    this.findings.find((finding) => finding.findingId === findingId)!.firstVerdict = verdict;
  }

  async saveVerification(findingId: string, { promptVersion, ...verification }: Verification): Promise<void> {
    Object.assign(
      this.findings.find((finding) => finding.findingId === findingId)!,
      verification,
    );
  }

  async findReported(): Promise<ReportedClaim[]> {
    return this.findings.flatMap(({ findingId, candidate, outcome, duplicateOf }) =>
      (outcome === 'valid' || outcome === 'unresolved') && duplicateOf === null ? [{ id: findingId, candidate, outcome, isDismissed: false }] : [],
    );
  }

  async saveDuplicates(duplicates: Duplicate[]): Promise<void> {
    for (const { id, duplicateOfId } of duplicates) {
      for (const finding of this.findings) {
        if (finding.findingId === id || finding.duplicateOf === id) finding.duplicateOf = duplicateOfId;
      }
    }
  }

  finish(
    input: ReviewInput | undefined,
    interruption: string | null,
  ): Omit<CaseResult, 'caseId' | 'retries' | 'seconds'> {
    // The code may group the files in another way than when the candidates were found.
    const isUnchecked = this.findings.some(({ outcome }) => outcome === null);
    const failure =
      interruption ??
      [...this.bundles.values()].find((saved) => saved.failure)?.failure ??
      [...this.failures.values()][0] ??
      (isUnchecked ? 'unchecked' : null);
    const { filesTotal, filesReviewed, gaps } = this.candidates ?? this.measure(input);
    // Verified candidates keep the order in which they were found, so two runs are easy to compare.
    const findings = this.findings.toSorted((a, b) => a.findingId.localeCompare(b.findingId, 'en', { numeric: true }));
    return {
      ...{ status: failure ? 'failed' : 'complete', failure, usage: this.usage, filesTotal, filesReviewed },
      ...{ gaps, unsupported: this.unsupported, findings },
    };
  }

  private measure(input: ReviewInput | undefined): Pick<Coverage, 'filesTotal' | 'filesReviewed' | 'gaps'> {
    if (!input) return { filesTotal: 0, filesReviewed: 0, gaps: [] };
    return measureCoverage(
      input,
      input.bundles.map((bundle) => {
        const saved = this.bundles.get(keyOf(bundle, input.baseSha));
        return { bundle, failure: saved ? saved.failure : 'temporary', hasVerdicts: false, gaps: saved?.gaps ?? [] };
      }),
    );
  }
}
