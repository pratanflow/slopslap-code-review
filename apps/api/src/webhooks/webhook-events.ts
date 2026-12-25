import { Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import type { Repository } from '../generated/prisma/client.js';
import { GitHubApp, GitHubUnavailableError } from '../github/github-app.js';
import { decideRemoval } from './decide-removal.js';

/** The fields used from GitHub's "installation" and "installation_repositories" events. */
interface InstallationPayload {
  action?: string;
  installation?: { id: number };
  repositories_removed?: { id: number }[];
}

@Injectable()
export class WebhookEvents {
  constructor(
    private readonly prisma: PrismaService,
    private readonly github: GitHubApp,
  ) {}

  /** Apply a verified delivery. Return false if the same delivery was already applied. */
  async receive(id: string, event: string, payload: InstallationPayload): Promise<boolean> {
    const removed = await this.confirmRemovals(await this.findReportedRemovals(event, payload));

    // Save the delivery and its effects together, so a crash cannot keep one without the other.
    return this.prisma.$transaction(async (tx) => {
      // GitHub reuses the ID when it sends a delivery again. The primary key lets only one through,
      // even when two copies arrive together.
      const { count } = await tx.webhookDelivery.createMany({ data: { id, event }, skipDuplicates: true });
      if (count === 0) return false;

      for (const { id, updatedAt } of removed) {
        // A changed updatedAt means that someone reconnected the repository during the check.
        await tx.repository.updateMany({
          where: { id, updatedAt, disconnectedAt: null },
          data: { disconnectedAt: new Date() },
        });
      }
      return true;
    });
  }

  /** Find the connected repositories that the event says the App was removed from. */
  private async findReportedRemovals(
    event: string,
    { action, installation, repositories_removed: removed = [] }: InstallationPayload,
  ): Promise<Repository[]> {
    const isUninstall = event === 'installation' && action === 'deleted';
    const isRemoval = event === 'installation_repositories' && action === 'removed';
    if (!installation || !(isUninstall || isRemoval)) return [];

    return this.prisma.repository.findMany({
      where: {
        installationId: String(installation.id),
        disconnectedAt: null,
        ...(isRemoval && { githubId: { in: removed.map(({ id }) => String(id)) } }),
      },
    });
  }

  private async confirmRemovals(reported: Repository[]): Promise<Repository[]> {
    const decisions = await Promise.all(
      reported.map(async ({ installationId, githubId }) =>
        decideRemoval(await this.github.checkAccess(installationId, githubId)),
      ),
    );
    // Failing here leaves the delivery unrecorded, so GitHub can send it again.
    if (decisions.includes('retry')) {
      throw new GitHubUnavailableError('GitHub could not confirm a reported removal.');
    }
    return reported.filter((_, index) => decisions[index] === 'disconnect');
  }
}
