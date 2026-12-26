import type { Prisma, PrismaClient, Review } from './generated/prisma/client.js';

/** The first attempt and at most two automatic retries (NFR-REL-006). */
export const MAX_ATTEMPTS = 3;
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

/** End an unfinished attempt. Queue the review again after the delay, or fail it if no attempts remain. */
export async function retryOrFail(prisma: PrismaClient, attempt: Attempt, delayMs: number): Promise<void> {
  if (attempt.attempts >= MAX_ATTEMPTS) return fail(prisma, attempt);
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.review.updateMany({
      where: heldBy(attempt),
      data: { status: 'queued', leaseExpiresAt: null },
    });
    if (count > 0) await dispatchAgain(tx, attempt.id, delayMs);
  });
}

export async function fail(prisma: PrismaClient, attempt: Attempt): Promise<void> {
  await prisma.review.updateMany({
    where: heldBy(attempt),
    data: { status: 'failed', leaseExpiresAt: null, finishedAt: new Date() },
  });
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
