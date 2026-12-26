import { createHash } from 'node:crypto';
import {
  type Attempt,
  type Finding,
  heldBy,
  type InferenceStage,
  leaseEnd,
  type Prisma,
  type PrismaClient,
} from '@slopslap/backend';
import type { Bundle } from '../context/review-input.js';
import { type InferenceClient, UnusableAnswerError, type Usage } from '../inference/inference-client.js';
import {
  type AdvisoryCandidate,
  advisoryCandidate,
  type DefectCandidate,
  defectCandidate,
} from '../pipeline/candidate-prompt.js';
import type { Candidates } from '../pipeline/find-candidates.js';
import { type VerdictAnswer, verdictAnswer } from '../pipeline/verdict-prompt.js';
import type { Verification } from '../pipeline/verify-candidate.js';

/** A saved claim whose checks are not finished. */
export interface OpenFinding {
  id: string;
  candidate: DefectCandidate | AdvisoryCandidate;
  /** The first assessment, if it was uncertain. */
  first: VerdictAnswer | null;
}

/**
 * Saves each finished step of a review, so that a retry resumes instead of starting again (NFR-REL-006).
 * A worker that lost the review can no longer save results.
 */
export class ReviewCheckpoints {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly attempt: Attempt,
  ) {}

  /** Ask through the client and save what each answer used, even if the answer or the review is useless. */
  meter(client: Pick<InferenceClient, 'ask'>, stage: InferenceStage): Pick<InferenceClient, 'ask'> {
    return {
      ask: async (question, signal) => {
        try {
          const result = await client.ask(question, signal);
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

  /** Return the unfinished findings of a bundle, or undefined if its candidates were not saved yet. */
  async findOpen(bundle: Bundle, baseSha: string): Promise<OpenFinding[] | undefined> {
    const saved = await this.prisma.reviewedBundle.findUnique({
      where: { reviewId_key: { reviewId: this.attempt.id, key: keyOf(bundle, baseSha) } },
      include: { findings: { where: { outcome: null }, orderBy: { position: 'asc' } } },
    });
    return saved?.findings.map(readFinding);
  }

  async saveCandidates(bundle: Bundle, baseSha: string, candidates: Candidates): Promise<OpenFinding[]> {
    const { defects, advisories, gaps, unsupported, promptVersion } = candidates;
    const claims = [
      ...defects.map((candidate) => ({ kind: 'defect' as const, candidate })),
      ...advisories.map((candidate) => ({ kind: 'advisory' as const, candidate })),
    ];
    const { findings } = await this.save((tx) =>
      tx.reviewedBundle.create({
        data: {
          reviewId: this.attempt.id,
          key: keyOf(bundle, baseSha),
          paths: storable(bundle.files.map(({ path }) => path)),
          gaps: storable(gaps),
          unsupported,
          promptVersion,
          findings: {
            create: claims.map(({ kind, candidate }, position) => ({ position, kind, candidate: storable(candidate) })),
          },
        },
        include: { findings: { orderBy: { position: 'asc' } } },
      }),
    );
    return findings.map(readFinding);
  }

  async saveFirstVerdict(findingId: string, answer: VerdictAnswer): Promise<void> {
    await this.save((tx) =>
      tx.finding.update({ where: { id: findingId }, data: { assessments: 1, firstVerdict: storable(answer) } }),
    );
  }

  async saveVerification(findingId: string, verification: Verification): Promise<void> {
    const { evidence, question, ...result } = verification;
    await this.save((tx) =>
      tx.finding.update({
        where: { id: findingId },
        data: { ...result, evidence: storable(evidence), question: question && clean(question) },
      }),
    );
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
      data: [{ ...usage, stage, reviewId: this.attempt.id, attempt: this.attempt.attempts }],
      skipDuplicates: true,
    });
  }
}

/** The same revisions always give the same bundles, so the names are enough. */
function keyOf({ files }: Bundle, baseSha: string): string {
  const names = JSON.stringify([baseSha, ...files.map(({ path }) => path).sort()]);
  return createHash('sha256').update(names).digest('hex');
}

function readFinding({ id, kind, candidate, firstVerdict }: Finding): OpenFinding {
  return {
    id,
    candidate: (kind === 'defect' ? defectCandidate : advisoryCandidate).parse(candidate),
    first: firstVerdict === null ? null : verdictAnswer.parse(firstVerdict),
  };
}

function storable(value: object): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value), (_, part: unknown) => (typeof part === 'string' ? clean(part) : part));
}

/** Remove what PostgreSQL cannot store. Otherwise a model could make a review fail with one character. */
function clean(text: string): string {
  return text.replaceAll('\0', '').toWellFormed();
}
