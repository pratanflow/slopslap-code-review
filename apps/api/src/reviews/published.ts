import { NotFoundException } from '@nestjs/common';
import type { FindingOutcome, Prisma, PrismaClient, ReviewStatus } from '@slopslap/backend';

/** A review that ended with a result, even if that result is that nothing could be reviewed. */
export const WITH_REPORT = {
  status: { in: ['completed', 'partial', 'failed'] satisfies ReviewStatus[] },
  filesTotal: { not: null },
} satisfies Prisma.ReviewWhereInput;

/** The findings that a report shows. */
export const IN_REPORT = {
  outcome: { in: ['valid', 'unresolved'] satisfies FindingOutcome[] },
  duplicateOfId: null,
} satisfies Prisma.FindingWhereInput;

/** Accept only findings that a report shows, so a reply never reveals that a hidden one exists. */
export async function requireFinding(prisma: PrismaClient, repositoryId: string, id: string): Promise<void> {
  const found = await prisma.finding.findFirst({
    where: { id, ...IN_REPORT, bundle: { review: { ...WITH_REPORT, pullRequest: { repositoryId } } } },
    select: { id: true },
  });
  if (!found) throw new NotFoundException();
}
