import { Logger } from '@nestjs/common';
import type { FailureCategory, PrismaClient, TraceEvent, TraceOutcome } from '../generated/prisma/client.js';
import { GitHubRejectedError, GitHubUnavailableError } from '../github/github-app.js';
import { recordSecurityEvent } from './audit.js';
import { inContext } from './context.js';

/** A step of a review that has ended. It has no field for text, so it cannot hold repository content (NFR-OBS-004). */
export type Step = Omit<TraceEvent, 'id' | 'category'> & { category?: FailureCategory };

/** An error that says how to classify it. */
export interface CategorizedError extends Error {
  readonly category: FailureCategory;
}

const logger = new Logger('Trace');

/** Save a step of a review for operators, and log it. A failure here never affects the review itself. */
export async function recordStep(prisma: PrismaClient, step: Step): Promise<void> {
  const { reviewId, attempt, operation, outcome, category, startedAt, finishedAt } = step;
  const durationMs = finishedAt.getTime() - startedAt.getTime();
  await inContext({ reviewId, attempt }, async () => {
    const event = { operation, outcome, ...(category && { category }), durationMs };
    if (outcome === 'failed') logger.warn(event);
    else logger.log(event);
    try {
      await prisma.traceEvent.create({ data: step });
    } catch (error) {
      logger.error(error);
    }
    if (category === 'unroutable') await recordSecurityEvent(prisma, { action: 'infer', outcome: 'denied', reviewId });
  });
}

/** Do one step of a review, and record how long it took and how it ended. */
export async function traceStep<T>(
  prisma: PrismaClient,
  step: Pick<Step, 'reviewId' | 'attempt' | 'operation'>,
  signal: AbortSignal,
  work: () => Promise<T>,
): Promise<T> {
  const startedAt = new Date();
  const record = (outcome: TraceOutcome, category?: FailureCategory) =>
    recordStep(prisma, { ...step, outcome, category, startedAt, finishedAt: new Date() });
  try {
    const result = await work();
    await record('succeeded');
    return result;
  } catch (error) {
    // The work was stopped, so its error says nothing about the step.
    if (signal.aborted) await record('cancelled');
    else await record('failed', categorize(error));
    throw error;
  }
}

export function categorize(error: unknown): FailureCategory {
  if (error instanceof GitHubUnavailableError) return 'githubUnavailable';
  if (error instanceof GitHubRejectedError) return 'githubRejected';
  return (error as Partial<CategorizedError> | undefined)?.category ?? 'unexpected';
}
