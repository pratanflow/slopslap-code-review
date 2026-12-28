import { Prisma } from '../generated/prisma/client.js';

/**
 * Prisma's codes for a database that could not be reached or did not answer in time, a lost connection, no free
 * connection, and a transaction that conflicted or took too long.
 */
const TEMPORARY = new Set(['P1001', 'P1002', 'P1008', 'P1017', 'P2024', 'P2028', 'P2034', 'P2037']);

/** Whether a database error may pass by itself, for example while the network of a new container starts. */
export function isDatabaseUnavailable(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && TEMPORARY.has(error.code);
}
