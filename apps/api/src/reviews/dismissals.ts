import { Injectable } from '@nestjs/common';
import { type Prisma, PrismaService } from '@slopslap/backend';
import { requireFinding } from './published.js';

export const WITH_AUTHOR = { include: { user: { select: { name: true } } } } satisfies Prisma.FindingDismissalDefaultArgs;
export type DismissalWithAuthor = Prisma.FindingDismissalGetPayload<typeof WITH_AUTHOR>;

/** Dismisses findings that describe intended behavior (FR-FEEDBACK-002). The caller has checked access. */
@Injectable()
export class Dismissals {
  constructor(private readonly prisma: PrismaService) {}

  /** Dismiss the finding for everyone. If it already is, keep the first dismissal. */
  async dismiss(repositoryId: string, findingId: string, userId: string, note: string | null) {
    await requireFinding(this.prisma, repositoryId, findingId);
    await this.prisma.$transaction(async (tx) => {
      const data = { findingId, userId, note };
      const { count } = await tx.findingDismissal.createMany({ data, skipDuplicates: true });
      if (count > 0) await this.requestSummary(tx, findingId);
    });
    return this.show(findingId);
  }

  /** Make the finding active again. */
  async restore(repositoryId: string, findingId: string) {
    await requireFinding(this.prisma, repositoryId, findingId);
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.findingDismissal.deleteMany({ where: { findingId } });
      if (count > 0) await this.requestSummary(tx, findingId);
    });
    return this.show(findingId);
  }

  /** Have a worker correct the counts on GitHub, if the pull request has a summary. */
  private async requestSummary(tx: Prisma.TransactionClient, findingId: string): Promise<void> {
    await tx.pullRequest.updateMany({
      where: {
        summaryCommentId: { not: null },
        reviews: { some: { bundles: { some: { findings: { some: { id: findingId } } } } } },
      },
      data: { summaryDueAt: new Date() },
    });
  }

  private async show(findingId: string) {
    const dismissal = await this.prisma.findingDismissal.findUnique({ where: { findingId }, ...WITH_AUTHOR });
    return { dismissal: presentDismissal(dismissal) };
  }
}

export function presentDismissal(dismissal: DismissalWithAuthor | null) {
  return dismissal && { by: dismissal.user?.name ?? null, at: dismissal.createdAt, note: dismissal.note };
}
