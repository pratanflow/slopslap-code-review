import { createHash } from 'node:crypto';
import {
  type Attempt,
  type Finding,
  type FindingDismissal,
  type FindingRating,
  type FindingRecording,
  heldBy,
  type CoverageGap,
  type InferenceFailure,
  type InferenceStage,
  leaseEnd,
  type Review,
  type ReviewedBundle,
  type Prisma,
  type PrismaClient,
  traceStep,
} from '@slopslap/backend';
import { hashContext } from '../context/context-hash.js';
import type { Bundle, ReviewInput } from '../context/review-input.js';
import { type InferenceClient, UnusableAnswerError, type Usage } from '../inference/inference-client.js';
import {
  type AdvisoryCandidate,
  advisoryCandidate,
  CANDIDATE_PROMPT_VERSION,
  type DefectCandidate,
  defectCandidate,
} from '../pipeline/candidate-prompt.js';
import type { Candidates } from '../pipeline/find-candidates.js';
import { DUPLICATE_PROMPT_VERSION, type Duplicate, type ReportedClaim } from '../pipeline/find-duplicates.js';
import { MATCH_PROMPT_VERSION } from '../pipeline/match-claim.js';
import { CHANGE_PROMPT_VERSION } from '../recordings/change-prompt.js';
import type { Recorded } from '../recordings/recorder.js';
import { RECORDING_PROMPT_VERSION, type RecordingScript } from '../recordings/recording-prompt.js';
import { VERDICT_PROMPT_VERSION, type VerdictAnswer, verdictAnswer } from '../pipeline/verdict-prompt.js';
import type { OpenClaim, Verification } from '../pipeline/verify-candidates.js';
import { type Coverage, measureCoverage } from './coverage.js';

const PROMPT_VERSIONS: Record<InferenceStage, string> = {
  candidates: CANDIDATE_PROMPT_VERSION,
  verification: VERDICT_PROMPT_VERSION,
  deduplication: DUPLICATE_PROMPT_VERSION,
  comparison: MATCH_PROMPT_VERSION,
  recording: RECORDING_PROMPT_VERSION,
  demonstration: CHANGE_PROMPT_VERSION,
};

/** Who answers the questions of a review. */
export interface ReviewModels {
  model: string;
  /** Checks critical and high defects again. Null if nobody does. */
  checkModel: string | null;
}

/** A claim of one review, and the code that it depends on. */
export interface FindingInContext {
  id: string;
  kind: Finding['kind'];
  contextHash: string;
  candidate: DefectCandidate | AdvisoryCandidate;
}

/**
 * Saves each finished step of a review, so that a retry resumes instead of starting again (NFR-REL-006).
 * A worker that lost the review can no longer save results.
 */
export class ReviewCheckpoints {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly attempt: Attempt & Pick<Review, 'pullRequestId'>,
    /** Saved with each result. Without them, no later review takes the result over. */
    private readonly models: ReviewModels | null = null,
  ) {}

  /**
   * Ask through the client, and record each question in the trace. Save what each answer used, even if the answer or
   * the review is useless.
   */
  meter(client: Pick<InferenceClient, 'ask'>, stage: InferenceStage): Pick<InferenceClient, 'ask'> {
    return {
      ask: async (question, signal) => {
        const step = { reviewId: this.attempt.id, attempt: this.attempt.attempts, operation: stage };
        try {
          const result = await traceStep(this.prisma, step, signal, () => client.ask(question, signal));
          await this.saveUsage(result.usage, stage);
          return result;
        } catch (error) {
          if (error instanceof UnusableAnswerError) await this.saveUsage(error.usage, stage);
          throw error;
        }
      },
    };
  }

  /** Delete the results of bundles that no longer exist, because the base of the pull request moved. */
  async keepOnly(bundles: Bundle[], baseSha: string): Promise<void> {
    const keys = bundles.map((bundle) => keyOf(bundle, baseSha));
    await this.save((tx) =>
      tx.reviewedBundle.deleteMany({ where: { reviewId: this.attempt.id, key: { notIn: keys } } }),
    );
  }

  /**
   * Take over what an unfinished review of the same revision already found (NFR-REL-002). What it could not finish
   * is left open, and an assessment that it made still counts. The other review does not change.
   */
  async reuse(reviewId: string, { bundles, baseSha, headSha }: ReviewInput): Promise<void> {
    const keys = bundles.map((bundle) => keyOf(bundle, baseSha));
    await this.save(async (tx) => {
      // An earlier attempt may have copied them already, and may have continued since.
      const known = await tx.reviewedBundle.findMany({ where: { reviewId: this.attempt.id }, select: { key: true } });
      const finished = await tx.reviewedBundle.findMany({
        where: {
          reviewId,
          review: { headSha },
          key: { in: keys, notIn: known.map(({ key }) => key) },
          failure: null,
        },
        include: { findings: { include: { ratings: true, dismissal: true, recording: true } } },
      });
      for (const { findings, id: _, createdAt, ...bundle } of finished) {
        // Part of the bundle has no review yet, so review it again as a whole.
        if (isPartial(bundle.gaps)) continue;
        await tx.reviewedBundle.create({
          data: {
            ...copyBundle(bundle, this.attempt.id),
            reused: findings.every(({ outcome }) => outcome !== null),
            findings: { create: findings.map(copyFinding) },
          },
        });
      }
    });
  }

  /**
   * Take over the finished bundles of earlier reviews of this pull request whose code did not change since, so that a
   * push costs only what it touches (ADR 0029). The hash covers the diffs of a bundle and of all that is linked to it.
   * The same questions to the same models about the same code would only give another random answer.
   *
   * Ratings stay where they are, because the overview counts them. Dismissals and recordings belong to the claim.
   */
  async reuseUnchanged(input: ReviewInput): Promise<void> {
    if (!this.models) return;
    const { hashes, isNoticed } = describeContext(input);
    if (hashes.length === 0) return;
    const keys = input.bundles.map((bundle) => keyOf(bundle, input.baseSha));
    await this.save(async (tx) => {
      const known = await tx.reviewedBundle.findMany({ where: { reviewId: this.attempt.id }, select: { key: true } });
      const saved = await tx.reviewedBundle.findMany({
        where: {
          ...this.models,
          key: { in: keys, notIn: known.map(({ key }) => key) },
          contextHash: { in: hashes },
          review: { id: { not: this.attempt.id }, pullRequestId: this.attempt.pullRequestId },
          failure: null,
          promptVersion: CANDIDATE_PROMPT_VERSION,
          findings: { every: { outcome: { not: null }, promptVersion: VERDICT_PROMPT_VERSION } },
        },
        include: { findings: true, review: { select: { bundles: { select: { paths: true } } } } },
        orderBy: { createdAt: 'desc' },
      });
      const taken = new Set<string>();
      for (const { findings, review, ...bundle } of saved) {
        const isSame = findings.every((finding) => isNoticed(finding, bundle.contextHash!, review.bundles));
        if (taken.has(bundle.key) || !isSame || isPartial(bundle.gaps)) continue;
        taken.add(bundle.key);
        // Only now, because a recording is large.
        const complete = await tx.finding.findMany({
          where: { bundleId: bundle.id },
          include: { dismissal: true, recording: true },
        });
        const { id: _, createdAt: __, ...copy } = bundle;
        await tx.reviewedBundle.create({
          data: {
            ...copyBundle(copy, this.attempt.id),
            reused: true,
            findings: { create: complete.map((finding) => copyFinding({ ...finding, ratings: [] })) },
          },
        });
      }
    });
  }

  /** Return the findings that still need a check, or undefined if the bundle itself needs a review. */
  async findOpen(bundle: Bundle, baseSha: string): Promise<OpenClaim[] | undefined> {
    const saved = await this.prisma.reviewedBundle.findUnique({
      where: { reviewId_key: { reviewId: this.attempt.id, key: keyOf(bundle, baseSha) } },
      include: { findings: { where: { outcome: null, failure: null }, orderBy: { position: 'asc' } } },
    });
    return saved?.findings.map(readFinding);
  }

  async saveCandidates(bundle: Bundle, input: ReviewInput, candidates: Candidates): Promise<OpenClaim[]> {
    const { defects, advisories, gaps, unsupported, promptVersion } = candidates;
    const claims = [
      ...defects.map((candidate) => ({ kind: 'defect' as const, candidate })),
      ...advisories.map((candidate) => ({ kind: 'advisory' as const, candidate })),
    ];
    const { findings } = await this.save((tx) =>
      tx.reviewedBundle.create({
        data: {
          reviewId: this.attempt.id,
          key: keyOf(bundle, input.baseSha),
          contextHash: hashContext(bundle, input),
          paths: storable(bundle.files.map(({ path }) => path)),
          gaps: storable(gaps),
          unsupported,
          promptVersion,
          ...this.models,
          findings: {
            create: claims.map(({ kind, candidate }, position) => ({ position, kind, candidate: storable(candidate) })),
          },
        },
        include: { findings: { orderBy: { position: 'asc' } } },
      }),
    );
    return findings.map(readFinding);
  }

  /** Record that a bundle cannot be reviewed, so that a retry does not ask again. */
  async saveBundleFailure(bundle: Bundle, baseSha: string, failure: InferenceFailure): Promise<void> {
    await this.save((tx) =>
      tx.reviewedBundle.create({
        data: {
          reviewId: this.attempt.id,
          key: keyOf(bundle, baseSha),
          paths: storable(bundle.files.map(({ path }) => path)),
          gaps: [],
          unsupported: 0,
          promptVersion: CANDIDATE_PROMPT_VERSION,
          failure,
        },
      }),
    );
  }

  /** Record that a finding cannot be checked, which says nothing about whether it is true. */
  async saveFindingFailure(findingId: string, failure: InferenceFailure): Promise<void> {
    await this.save((tx) => tx.finding.update({ where: { id: findingId }, data: { failure } }));
  }

  /** Find out how much of the change is reviewed, from what was saved by this and earlier attempts. */
  async measure(input: ReviewInput): Promise<Coverage> {
    const saved = await this.prisma.reviewedBundle.findMany({
      where: { reviewId: this.attempt.id },
      include: { findings: { select: { outcome: true, failure: true } } },
    });
    const byKey = new Map(saved.map((bundle) => [bundle.key, bundle]));
    return measureCoverage(
      input,
      input.bundles.map((bundle) => {
        const result = byKey.get(keyOf(bundle, input.baseSha));
        if (!result) return { bundle, failure: 'temporary', hasVerdicts: false, gaps: [] };
        const unchecked = result.findings.filter(({ outcome }) => outcome === null);
        const isOpen = unchecked.some(({ failure }) => failure === null);
        return {
          bundle,
          failure: isOpen ? 'temporary' : (result.failure ?? unchecked[0]?.failure ?? null),
          hasVerdicts: unchecked.length < result.findings.length,
          gaps: result.gaps as CoverageGap[],
        };
      }),
    );
  }

  async saveFirstVerdict(findingId: string, answer: VerdictAnswer): Promise<void> {
    await this.save((tx) =>
      tx.finding.update({ where: { id: findingId }, data: { assessments: 1, firstVerdict: storable(answer) } }),
    );
  }

  async saveVerification(findingId: string, verification: Verification): Promise<void> {
    const { evidence, question, checks: _, ...result } = verification;
    await this.save((tx) =>
      tx.finding.update({
        where: { id: findingId },
        data: { ...result, evidence: storable(evidence), question: question && clean(question) },
      }),
    );
  }

  /** Find what the report would show, including what a person dismissed, in the order of the review. */
  async findReported(): Promise<ReportedClaim[]> {
    const findings = await this.prisma.finding.findMany({
      where: { ...REPORTED, bundle: { reviewId: this.attempt.id } },
      include: { dismissal: true },
      orderBy: [{ bundle: { createdAt: 'asc' } }, { position: 'asc' }],
    });
    return findings.map((finding) => ({
      id: finding.id,
      outcome: finding.outcome as ReportedClaim['outcome'],
      candidate: readFinding(finding).candidate,
      isDismissed: finding.dismissal !== null,
    }));
  }

  async saveDuplicates(duplicates: Duplicate[]): Promise<void> {
    await this.save(async (tx) => {
      for (const { id, duplicateOfId } of duplicates) {
        await tx.finding.update({ where: { id }, data: { duplicateOfId } });
        // A retry can find that the shown one repeats another one, too.
        await tx.finding.updateMany({ where: { duplicateOfId: id }, data: { duplicateOfId } });
      }
    });
  }

  /**
   * Find what people dismissed in other reviews of this pull request, as far as its code is still the same. Leave out
   * dismissals that this review already has a copy of.
   */
  async findDismissed(input: ReviewInput): Promise<FindingInContext[]> {
    const known = await this.prisma.findingDismissal.findMany({
      where: { finding: { bundle: { reviewId: this.attempt.id } } },
      select: { originId: true },
    });
    const findings = await this.findInContext(input, {
      dismissal: { is: { originId: { notIn: known.map(({ originId }) => originId) } } },
      bundle: { review: { id: { not: this.attempt.id }, pullRequestId: this.attempt.pullRequestId } },
    });
    // Several reviews can have a copy of the same dismissal.
    return [...new Map(findings.map((finding) => [finding.dismissal!.originId, finding])).values()];
  }

  /** Find what this review would report as active. */
  findActive(input: ReviewInput): Promise<FindingInContext[]> {
    return this.findInContext(input, {
      ...REPORTED,
      dismissal: { is: null },
      bundle: { reviewId: this.attempt.id },
    });
  }

  /** Find the confirmed defects that nobody dismissed and that have no recording yet. */
  async findUnrecorded(): Promise<{ id: string; candidate: DefectCandidate }[]> {
    const findings = await this.prisma.finding.findMany({
      where: {
        kind: 'defect',
        outcome: 'valid',
        duplicateOfId: null,
        dismissal: { is: null },
        recording: { is: null },
        bundle: { reviewId: this.attempt.id },
      },
      orderBy: [{ bundle: { createdAt: 'asc' } }, { position: 'asc' }],
    });
    return findings.map(({ id, candidate }) => ({ id, candidate: defectCandidate.parse(candidate) }));
  }

  async saveRecording(findingId: string, { script, stubs }: RecordingScript, { checks, image, video }: Recorded): Promise<void> {
    await this.save((tx) =>
      tx.findingRecording.create({
        data: {
          findingId,
          isReproduced: checks.some(({ isMet }) => !isMet),
          checks: storable(checks),
          script: clean(script),
          stubs: storable(stubs),
          image,
          video,
        },
      }),
    );
  }

  private async findInContext(input: ReviewInput, where: Prisma.FindingWhereInput) {
    const { hashes, isNoticed } = describeContext(input);
    const findings = await this.prisma.finding.findMany({
      where: { AND: [where, { bundle: { contextHash: { in: hashes } } }] },
      include: {
        bundle: {
          select: { contextHash: true, review: { select: { bundles: { select: { paths: true } } } } },
        },
        dismissal: true,
      },
      orderBy: [{ bundle: { createdAt: 'asc' } }, { position: 'asc' }],
    });
    const isSame = ({ bundle, ...finding }: (typeof findings)[number]) =>
      isNoticed(finding, bundle.contextHash!, bundle.review.bundles);
    return findings.filter(isSame).map(({ dismissal, bundle, ...finding }) => {
      const { id, candidate } = readFinding(finding);
      return { id, candidate, dismissal, kind: finding.kind, contextHash: bundle.contextHash! };
    });
  }

  /** Dismiss a finding of this review like an earlier one, unless a person has just reversed that dismissal. */
  async carryDismissal(fromId: string, toId: string): Promise<void> {
    await this.save(async (tx) => {
      // The unchanged value locks the row, so that a reversal waits and then also deletes the copy.
      const [dismissal] = await tx.findingDismissal.updateManyAndReturn({
        where: { findingId: fromId },
        data: { findingId: fromId },
      });
      if (dismissal) await tx.findingDismissal.create({ data: { ...dismissal, findingId: toId } });
    });
  }

  /** Change the results only while this attempt holds the review. */
  private save<T>(write: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      // This also locks the review, so nobody can cancel it or take it away before the write is done.
      const { count } = await tx.review.updateMany({
        where: heldBy(this.attempt),
        data: { leaseExpiresAt: leaseEnd() },
      });
      if (count === 0) throw new Error('The review was cancelled or given to another worker.');
      return write(tx);
    });
  }

  /** The answer was paid for, so count it even if the review was cancelled in the meantime (FR-EVAL-001). */
  private async saveUsage(usage: Usage, stage: InferenceStage): Promise<void> {
    await this.prisma.inferenceUsage.createMany({
      data: [
        {
          ...usage,
          stage,
          promptVersion: PROMPT_VERSIONS[stage],
          reviewId: this.attempt.id,
          attempt: this.attempt.attempts,
        },
      ],
      skipDuplicates: true,
    });
  }
}

/** The same revisions always give the same bundles, so the names are enough. */
export function keyOf({ files }: Bundle, baseSha: string): string {
  const names = JSON.stringify([baseSha, ...files.map(({ path }) => path).sort()]);
  return createHash('sha256').update(names).digest('hex');
}

/** What a report shows, as in groupFindings. */
const REPORTED = {
  outcome: { in: ['valid', 'unresolved'] },
  duplicateOfId: null,
} satisfies Prisma.FindingWhereInput;

/** Tell which results of other reviews are about the same code as this input. */
function describeContext(input: ReviewInput) {
  const changed = new Set(input.bundles.flatMap((bundle) => pathsOf(bundle)));
  /** The files that each hash covers. */
  const covered = new Map<string, Set<string>>();
  for (const bundle of input.bundles) {
    const hash = hashContext(bundle, input);
    const paths = [...pathsOf(bundle), ...bundle.related, ...bundle.available];
    if (hash !== null) covered.set(hash, new Set([...(covered.get(hash) ?? []), ...paths]));
  }
  return {
    hashes: [...covered.keys()],
    /** A check can also rest on a changed file that the hash does not cover, so nobody would notice an edit there. */
    isNoticed({ evidence, candidate }: Pick<Finding, 'evidence' | 'candidate'>, hash: string, bundles: { paths: Prisma.JsonValue }[]) {
      const changedThen = new Set(bundles.flatMap(({ paths }) => paths as string[]));
      const cited = [evidence ?? [], (candidate as unknown as DefectCandidate).evidence].flat() as { path: string }[];
      return cited.every(({ path }) => covered.get(hash)!.has(path) || !(changed.has(path) || changedThen.has(path)));
    },
  };
}

const isPartial = (gaps: Prisma.JsonValue) => (gaps as CoverageGap[]).some(({ reason }) => reason === 'review-failed');

function copyBundle(bundle: Omit<ReviewedBundle, 'id' | 'createdAt'>, reviewId: string) {
  return { ...bundle, reviewId, paths: bundle.paths as Prisma.InputJsonValue, gaps: bundle.gaps as Prisma.InputJsonValue };
}

const pathsOf = ({ files }: Bundle) => files.map(({ path }) => path);

/** Copy a claim without its failure, so that it is checked again. */
type FindingWithFeedback = Finding & {
  ratings: FindingRating[];
  dismissal: FindingDismissal | null;
  recording: FindingRecording | null;
};

/**
 * Keep the ratings, the dismissal, and the recording, because they are about the same claim. The review looks for
 * duplicates again, because the other finding gets a new ID or may be missing.
 */
function copyFinding({ id, bundleId, failure, duplicateOfId, ratings, dismissal, recording, ...finding }: FindingWithFeedback) {
  return {
    ...finding,
    candidate: finding.candidate as Prisma.InputJsonValue,
    firstVerdict: finding.firstVerdict ?? undefined,
    evidence: finding.evidence ?? undefined,
    ratings: { create: ratings.map(({ findingId, ...rating }) => rating) },
    ...(recording && {
      recording: {
        create: {
          ...recording,
          findingId: undefined,
          checks: recording.checks as Prisma.InputJsonValue,
          stubs: recording.stubs as Prisma.InputJsonValue,
        },
      },
    }),
    ...(dismissal && { dismissal: { create: { ...dismissal, findingId: undefined } } }),
  };
}

function readFinding({ id, kind, candidate, firstVerdict }: Finding): OpenClaim {
  return {
    id,
    candidate: (kind === 'defect' ? defectCandidate : advisoryCandidate).parse(candidate),
    first: firstVerdict === null ? null : verdictAnswer.parse(firstVerdict),
  };
}

/** Convert a value for a JSON column. */
export function storable(value: object): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value), (_, part: unknown) => (typeof part === 'string' ? clean(part) : part));
}

/** Remove what PostgreSQL cannot store. Otherwise a model could make a review fail with one character. */
function clean(text: string): string {
  return text.replaceAll('\0', '').toWellFormed();
}
