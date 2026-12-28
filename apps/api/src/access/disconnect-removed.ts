import { type Prisma, type Repository, saveSecurityEvent } from '@slopslap/backend';

/** Disconnect a repository that GitHub no longer lets the App use (ADR 0009). */
export async function disconnectRemoved(
  tx: Prisma.TransactionClient,
  { id, updatedAt }: Pick<Repository, 'id' | 'updatedAt'>,
): Promise<void> {
  // A changed updatedAt means that someone reconnected the repository during the check.
  const { count } = await tx.repository.updateMany({
    where: { id, updatedAt, disconnectedAt: null },
    data: { disconnectedAt: new Date() },
  });
  if (count > 0) await saveSecurityEvent(tx, { action: 'disconnect', outcome: 'succeeded', repositoryId: id });
}
