import type { Prisma, PrismaClient, Review } from './generated/prisma/client.js';

/** The first attempt and at most two automatic retries (NFR-REL-006). */
export const MAX_ATTEMPTS = 3;
/** How long to keep trying to publish a finished result while GitHub is unavailable. */
export const PUBLICATION_WINDOW_MS = 24 * 60 * 60 * 1000;
/** How long a worker may stay silent before its review is given to another one (NFR-REL-007). */
export const LEASE_MS = 60 * 1000;

/** One worker's attempt at a review. The number tells it apart from an attempt that replaced it. */
export type Attempt = Pick<Review, 'id' | 'attempts'>;

/** Match the review only while this attempt still holds it, so a displaced worker cannot change it. */
export function heldBy({ id, attempts }: Attempt) {
  return { id, attempts, status: 'running' } satisfies Prisma.ReviewWhereInput;
}

/** When a claim ends unless its worker reports before then. */
export function leaseEnd(): Date {
  return new Date(Date.now() + LEASE_MS);
}

/**
 * End an unfinished attempt, and queue the review again after the delay. If no attempts remain, fail it. A finished
 * result only waits for its publication, which costs nothing to repeat, so it gets time instead of attempts.
 * Return false if the attempt no longer held the review.
 */
export async function retryOrFail(prisma: PrismaClient, attempt: Attempt, delayMs: number): Promise<boolean> {
  const review = await prisma.review.findFirst({ where: heldBy(attempt) });
  if (!review) return false;
  const canRetry = review.analyzedAt
    ? Date.now() - review.analyzedAt.getTime() < PUBLICATION_WINDOW_MS
    : review.attempts < MAX_ATTEMPTS;
  if (!canRetry) return finish(prisma, attempt);
  return prisma.$transaction(async (tx) => {
    const { count } = await tx.review.updateMany({
      where: heldBy(attempt),
      data: { status: 'queued', leaseExpiresAt: null },
    });
    if (count > 0) await dispatchAgain(tx, attempt.id, delayMs);
    return count > 0;
  });
}

/**
 * End the review with the result of its analysis, published or not. Without a result, it failed. Return false if
 * the attempt no longer held the review.
 */
export async function finish(prisma: PrismaClient, attempt: Attempt): Promise<boolean> {
  // The outcome never changes once it is set, so it is safe to read it first.
  const review = await prisma.review.findFirst({ where: heldBy(attempt), select: { outcome: true } });
  const { count } = await prisma.review.updateMany({
    where: heldBy(attempt),
    data: { status: review?.outcome ?? 'failed', leaseExpiresAt: null, finishedAt: new Date() },
  });
  return count > 0;
}

/** Cancel the matching reviews that are waiting or running, and return how many there were (FR-PR-003). */
export async function cancelReviews(
  tx: Prisma.TransactionClient,
  where: Prisma.ReviewWhereInput,
): Promise<number> {
  const { count } = await tx.review.updateMany({
    where: { ...where, status: { in: ['queued', 'running'] } },
    data: { status: 'cancelled', leaseExpiresAt: null, finishedAt: new Date() },
  });
  return count;
}

/** Send the review to the queue again after the delay. */
export async function dispatchAgain(
  tx: Prisma.TransactionClient,
  reviewId: string,
  delayMs: number,
): Promise<void> {
  const entry = { dispatchedAt: null, dispatchAt: new Date(Date.now() + delayMs) };
  await tx.outboxEntry.upsert({ where: { reviewId }, update: entry, create: { reviewId, ...entry } });
}
