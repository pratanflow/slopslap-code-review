import type { FindingOutcome, Prisma, ReviewStatus } from '@slopslap/backend';

/** A review that ended with a result, even if that result is that nothing could be reviewed. */
export const WITH_REPORT = {
  status: { in: ['completed', 'partial', 'failed'] satisfies ReviewStatus[] },
  filesTotal: { not: null },
} satisfies Prisma.ReviewWhereInput;

/** The findings that a report shows. */
export const IN_REPORT = {
  outcome: { in: ['valid', 'unresolved'] satisfies FindingOutcome[] },
} satisfies Prisma.FindingWhereInput;
