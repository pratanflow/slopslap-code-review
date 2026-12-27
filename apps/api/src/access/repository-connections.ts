import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  GitHubApp,
  GitHubUnavailableError,
  listAdministeredRepositories,
  PrismaService,
  type Repository,
} from '@slopslap/backend';
import type { Auth } from '../auth/auth.js';
import { AUTH } from '../auth/auth.token.js';
import type { Permission } from './decide-access.js';
import { isRecoveryOver } from './recovery-window.js';
import { RepositoryAccess } from './repository-access.js';

/** What the App needs to review changes and publish comments. */
const REVIEW_PERMISSIONS = { contents: 'read', pull_requests: 'write' } as const;

/** How many repositories to check at once, so a long list does not flood GitHub. */
const CHECKS_AT_ONCE = 10;

export interface RepositoryList {
  repositories: { repository: Repository; permission: Permission }[];
  /** GitHub could not confirm access to some repositories, so they are left out. */
  incomplete: boolean;
}

@Injectable()
export class RepositoryConnections {
  constructor(
    private readonly prisma: PrismaService,
    private readonly github: GitHubApp,
    private readonly access: RepositoryAccess,
    @Inject(AUTH) private readonly auth: Auth,
  ) {}

  /** List the connected repositories that a user may see, each checked with GitHub (FR-REPO-002). */
  async list(userId: string): Promise<RepositoryList> {
    const connected = await this.prisma.repository.findMany({
      where: { disconnectedAt: null },
      orderBy: [{ owner: 'asc' }, { name: 'asc' }],
    });
    const list: RepositoryList = { repositories: [], incomplete: false };
    for (let start = 0; start < connected.length; start += CHECKS_AT_ONCE) {
      const batch = connected.slice(start, start + CHECKS_AT_ONCE);
      const permissions = await Promise.all(batch.map((repository) => this.tryCheck(userId, repository)));
      batch.forEach((repository, index) => {
        const permission = permissions[index];
        if (permission === undefined) list.incomplete = true;
        else if (permission !== 'none') list.repositories.push({ repository, permission });
      });
    }
    return list;
  }

  /** Return undefined if GitHub cannot confirm access, so one failure does not hide the whole list. */
  private async tryCheck(userId: string, repository: Repository): Promise<Permission | undefined> {
    try {
      return await this.access.check(userId, repository);
    } catch (error) {
      if (error instanceof GitHubUnavailableError) return undefined;
      throw error;
    }
  }

  /**
   * List the repositories that a user could connect, including those already connected.
   * This only helps the user choose: connect() still checks the choice.
   */
  async listAvailable(userId: string): Promise<{ owner: string; name: string }[]> {
    const repositories = await listAdministeredRepositories(await this.getUserToken(userId));
    return repositories.sort((a, b) => `${a.owner}/${a.name}`.localeCompare(`${b.owner}/${b.name}`));
  }

  /** Return the user's GitHub token. Better Auth renews it if it has expired. */
  private async getUserToken(userId: string): Promise<string> {
    const account = await this.prisma.account.findFirstOrThrow({ where: { userId, providerId: 'github' } });
    let token: string | undefined;
    try {
      ({ accessToken: token } = await this.auth.api.getAccessToken({ body: { accountId: account.id, userId } }));
    } catch {
      // Leave out the cause, which can contain token details.
    }
    if (!token) throw new GitHubUnavailableError('The GitHub token of a user could not be renewed.');
    return token;
  }

  /** Connect a repository, or restore it if it was disconnected within the recovery window. */
  async connect(userId: string, owner: string, name: string): Promise<Repository> {
    const found = await this.github.findRepository(owner, name);
    // Use one reply for a missing repository, a missing App, and a user who is not an administrator.
    if (!found) throw new NotFoundException();
    if ((await this.access.check(userId, found)) !== 'admin') throw new NotFoundException();

    const missing = listMissing(found.permissions);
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

  /** List the permissions that the App lacks, such as "contents (read)". Without them, reviews fail. */
  async listMissingPermissions(repository: Repository): Promise<string[]> {
    return listMissing((await this.github.readPermissions(repository)) ?? {});
  }

  /** Disconnect a repository. Repeating this keeps the original time, so the deadline cannot move. */
  async disconnect(repositoryId: string): Promise<void> {
    await this.prisma.repository.updateMany({
      where: { id: repositoryId, disconnectedAt: null },
      data: { disconnectedAt: new Date() },
    });
  }
}

function listMissing(granted: Readonly<Record<string, string>>): string[] {
  return Object.entries(REVIEW_PERMISSIONS)
    .filter(([permission, level]) => !allows(granted[permission], level))
    .map(([permission, level]) => `${permission} (${level})`);
}

function allows(granted: string | undefined, required: 'read' | 'write'): boolean {
  return granted === 'write' || granted === required;
}
