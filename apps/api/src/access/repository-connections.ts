import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import type { Repository } from '../generated/prisma/client.js';
import { GitHubApp } from '../github/github-app.js';
import { isRecoveryOver } from './recovery-window.js';
import { RepositoryAccess } from './repository-access.js';

/** What the App needs to review changes and publish comments. */
const REVIEW_PERMISSIONS = { contents: 'read', pull_requests: 'write' } as const;

@Injectable()
export class RepositoryConnections {
  constructor(
    private readonly prisma: PrismaService,
    private readonly github: GitHubApp,
    private readonly access: RepositoryAccess,
  ) {}

  /** Connect a repository, or restore it if it was disconnected within the recovery window. */
  async connect(userId: string, owner: string, name: string): Promise<Repository> {
    const found = await this.github.findRepository(owner, name);
    // Use one reply for a missing repository, a missing App, and a user who is not an administrator.
    if (!found) throw new NotFoundException();
    if ((await this.access.check(userId, found)) !== 'admin') throw new NotFoundException();

    const missing = Object.entries(REVIEW_PERMISSIONS)
      .filter(([permission, level]) => !allows(found.permissions[permission], level))
      .map(([permission, level]) => `${permission} (${level})`);
    if (missing.length > 0) {
      throw new ConflictException(`The GitHub App needs these permissions: ${missing.join(', ')}.`);
    }

    const { githubId, installationId } = found;
    const current = { installationId, owner: found.owner, name: found.name };
    return this.prisma.$transaction(async (tx) => {
      const previous = await tx.repository.findUnique({ where: { githubId } });
      if (previous?.disconnectedAt && isRecoveryOver(previous.disconnectedAt, new Date())) {
        // The records have expired, so start again under a new ID even if they are not deleted yet.
        await tx.repository.deleteMany({
          where: { id: previous.id, disconnectedAt: previous.disconnectedAt },
        });
      }
      return tx.repository.upsert({
        where: { githubId },
        create: { githubId, ...current },
        update: { ...current, disconnectedAt: null },
      });
    });
  }

  /** Disconnect a repository. Repeating this keeps the original time, so the deadline cannot move. */
  async disconnect(repositoryId: string): Promise<void> {
    await this.prisma.repository.updateMany({
      where: { id: repositoryId, disconnectedAt: null },
      data: { disconnectedAt: new Date() },
    });
  }
}

function allows(granted: string | undefined, required: 'read' | 'write'): boolean {
  return granted === 'write' || granted === required;
}
