import { Logger } from '@nestjs/common';
import type { AuditEvent, Prisma, PrismaClient } from '../generated/prisma/client.js';
import { currentContext } from './context.js';
import { describeError } from './json-logger.js';

/** What happened, who did it, and to what. It has no field for text, so it cannot hold content or credentials. */
export type SecurityEvent = Pick<AuditEvent, 'action' | 'outcome'> &
  Partial<Pick<AuditEvent, 'actorId' | 'repositoryId' | 'reviewId'>>;

const logger = new Logger('Audit');

/** Save a security event (NFR-SEC-008). Pass a transaction to save it together with the change that it describes. */
export async function saveSecurityEvent(tx: Prisma.TransactionClient, event: SecurityEvent): Promise<void> {
  const { requestId } = currentContext();
  await tx.auditEvent.create({ data: { ...event, requestId } });
}

/** Save a security event that changes nothing else. A failure here is logged and never affects the request. */
export async function recordSecurityEvent(prisma: PrismaClient, event: SecurityEvent): Promise<void> {
  try {
    await saveSecurityEvent(prisma, event);
  } catch (error) {
    logger.error({ operation: 'save security event', outcome: 'failed', ...describeError(error) });
  }
}
