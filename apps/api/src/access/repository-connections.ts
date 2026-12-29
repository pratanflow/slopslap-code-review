import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  GitHubApp,
  GitHubUnavailableError,
  listUserRepositories,
  PrismaService,
  type Repository,
  saveSecurityEvent,
} from '@slopslap/backend';
import type { Auth } from '../auth/auth.js';
import { AUTH } from '../auth/auth.token.js';
import { AccessDenials } from '../operations/access-denials.js';
import type { Permission } from './decide-access.js';
import { isRecoveryOver } from './recovery-window.js';
import { RepositoryAccess } from './repository-access.js';

/** What the App needs to review changes and publish comments. */
const REVIEW_PERMISSIONS = { contents: 'read', pull_requests: 'write' } as const;

/** How many repositories to check at once, so a long list does not flood GitHub. */
const CHECKS_AT_ONCE = 20;

export interface RepositoryList {
  repositories: { repository: Repository; permission: Permission }[];
  /** GitHub could not confirm access to some repositories, so they are left out. */
  incomplete: boolean;
}

@Injectable()
export class RepositoryConnections {
  /** The repositories in the last list of each user. It only decides what to check first. */
  private readonly lastSeen = new Map<string, Set<string>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly github: GitHubApp,
    private readonly access: RepositoryAccess,
    private readonly denials: AccessDenials,
    @Inject(AUTH) private readonly auth: Auth,
  ) {}

  /** List the connected repositories that a user may see, each checked with GitHub (FR-REPO-002). */
  async list(userId: string): Promise<RepositoryList> {
    const connected = await this.prisma.repository.findMany({
      where: { disconnectedAt: null },
      orderBy: [{ owner: 'asc' }, { name: 'asc' }],
    });
    const list: RepositoryList = { repositories: [], incomplete: false };
    if (connected.length === 0) return list;

    const checks = new Map<string, Promise<Permission | undefined>>();
    const check = (repository: Repository) => {
      const started = checks.get(repository.id) ?? this.tryCheck(userId, repository);
      checks.set(repository.id, started);
      return started;
    };
    // To save time, check what the user saw last while GitHub lists what they can see now.
    const lastSeen = this.lastSeen.get(userId);
    const early = connected.filter(({ id }) => lastSeen?.has(id)).slice(0, CHECKS_AT_ONCE);
    const [visible] = await Promise.all([this.findVisible(userId, connected), ...early.map(check)]);
    if (!visible) return { repositories: [], incomplete: true };

    for (let start = 0; start < visible.repositories.length; start += CHECKS_AT_ONCE) {
      const batch = visible.repositories.slice(start, start + CHECKS_AT_ONCE);
      const permissions = await Promise.all(batch.map(check));
      batch.forEach((repository, index) => {
        const permission = permissions[index];
        if (permission === undefined) list.incomplete = true;
        else if (permission !== 'none') list.repositories.push({ repository, permission });
      });
    }
    this.lastSeen.set(userId, new Set(list.repositories.map(({ repository }) => repository.id)));
    return { ...list, incomplete: list.incomplete || visible.incomplete };
  }

  /**
   * Leave out the repositories that the user cannot see on GitHub, because checking all of them would take too long and
   * exceed GitHub's limit. The others still need a check. Return undefined if GitHub does not answer.
   */
  private async findVisible(
    userId: string,
    connected: Repository[],
  ): Promise<{ repositories: Repository[]; incomplete: boolean } | undefined> {
    try {
      const { repositories, suspendedInstallations } = await listUserRepositories(await this.getUserToken(userId));
      const ids = new Set(repositories.map(({ githubId }) => githubId));
      return {
        repositories: connected.filter(({ githubId }) => ids.has(githubId)),
        incomplete: connected.some(({ installationId }) => suspendedInstallations.includes(installationId)),
      };
    } catch (error) {
      if (error instanceof GitHubUnavailableError) return undefined;
      throw error;
    }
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
    const { repositories } = await listUserRepositories(await this.getUserToken(userId));
    return repositories
      .filter(({ isAdministered }) => isAdministered)
      .map(({ owner, name }) => ({ owner, name }))
      .sort((a, b) => `${a.owner}/${a.name}`.localeCompare(`${b.owner}/${b.name}`));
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
    if (!found || (await this.access.check(userId, found)) !== 'admin') {
      await this.denials.record({ action: 'connect', actorId: userId });
      throw new NotFoundException();
    }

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
      const repository = await tx.repository.upsert({
        where: { githubId },
        create: { githubId, ...current },
        update: { ...current, disconnectedAt: null },
      });
      // What was opened meanwhile does not start reviews by itself. The next check notes it.
      if (previous?.disconnectedAt) await tx.repositoryCheck.deleteMany({ where: { repositoryId: repository.id } });
      const event = { action: 'connect', outcome: 'succeeded', actorId: userId, repositoryId: repository.id } as const;
      await saveSecurityEvent(tx, event);
      return repository;
    });
  }

  /** List the permissions that the App lacks, such as "contents (read)". Without them, reviews fail. */
  async listMissingPermissions(repository: Repository): Promise<string[]> {
    return listMissing((await this.github.readPermissions(repository)) ?? {});
  }

  /** Disconnect a repository. Repeating this keeps the original time, so the deadline cannot move. */
  async disconnect(userId: string, repositoryId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.repository.updateMany({
        where: { id: repositoryId, disconnectedAt: null },
        data: { disconnectedAt: new Date() },
      });
      const event = { action: 'disconnect', outcome: 'succeeded', actorId: userId, repositoryId } as const;
      if (count > 0) await saveSecurityEvent(tx, event);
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
