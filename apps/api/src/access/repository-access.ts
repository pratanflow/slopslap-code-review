import { isDeepStrictEqual } from 'node:util';
import { Injectable } from '@nestjs/common';
import {
  GitHubApp,
  GitHubUnavailableError,
  PrismaService,
  type RepositoryClient,
  type RepositoryIdentity,
} from '@slopslap/backend';
import { type AccessEvidence, decideAccess, type Permission } from './decide-access.js';

interface GitHubAccount {
  id: number;
  login: string;
  type: string;
}

/** The names that GitHub's permission endpoints need. Names can change, unlike IDs. */
interface Names {
  user: GitHubAccount;
  owner: GitHubAccount;
  repository: string;
}

// Asks GitHub on every call and never caches permissions, so a revoked grant stops working on the next request.
@Injectable()
export class RepositoryAccess {
  /** What the last check of each user and repository used. It holds no answer about access. */
  private readonly lastChecks = new Map<string, { client: RepositoryClient; names: Names }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly github: GitHubApp,
  ) {}

  /** Return the permission that a signed-in user has on a connected repository. */
  async check(userId: string, repository: RepositoryIdentity): Promise<Permission> {
    const account = await this.prisma.account.findFirst({ where: { userId, providerId: 'github' } });
    if (!account) return 'none';

    const evidence = await this.collectEvidence(account.accountId, repository);
    return evidence ? decideAccess(evidence) : 'none';
  }

  /** Return null if the user, the repository, or the App's access to it no longer exists. */
  async collectEvidence(
    githubUserId: string,
    { installationId, githubId }: RepositoryIdentity,
  ): Promise<AccessEvidence | null> {
    const key = `${installationId}/${githubId}/${githubUserId}`;
    const last = this.lastChecks.get(key);
    // To save time, ask with the last client and names while a new token confirms the App's own access.
    // A failure here only means that the slower path below decides.
    const early = last && this.readTogether(last.client, last.names, githubUserId, githubId).catch(() => null);

    const client = await this.github.openRepository(installationId, { repository_ids: [Number(githubId)] });
    if (!client) return null;
    requirePermissions(client, last?.names);
    let evidence = await early;
    if (last && evidence) {
      this.lastChecks.set(key, { client, names: last.names });
      return evidence;
    }

    const names = await this.readNames(client, githubUserId, githubId);
    if (!names) return null;
    requirePermissions(client, names);
    evidence = await this.readGrants(client, names);
    this.lastChecks.set(key, { client, names });
    return evidence;
  }

  /** Read the names and the grants at once. Return null if the grants were read under an old name. */
  private async readTogether(
    client: RepositoryClient,
    names: Names,
    githubUserId: string,
    githubId: string,
  ): Promise<AccessEvidence | null> {
    const [current, evidence] = await Promise.all([
      this.readNames(client, githubUserId, githubId),
      this.readGrants(client, names),
    ]);
    // An old name may now belong to someone else.
    return isDeepStrictEqual(current, names) ? evidence : null;
  }

  private async readNames(client: RepositoryClient, githubUserId: string, githubId: string): Promise<Names | null> {
    const [user, repo] = await Promise.all([
      client.get<GitHubAccount>(`/user/${githubUserId}`),
      client.get<{ name: string; owner: GitHubAccount }>(`/repositories/${githubId}`),
    ]);
    if (!user || !repo) return null;
    const pick = ({ id, login, type }: GitHubAccount): GitHubAccount => ({ id, login, type });
    return { user: pick(user), owner: pick(repo.owner), repository: repo.name };
  }

  private async readGrants(
    client: RepositoryClient,
    { user, owner, repository }: Names,
  ): Promise<AccessEvidence | null> {
    const base = `/repos/${owner.login}/${repository}`;
    const inOrganization = owner.type === 'Organization';
    const [permission, directCollaborators, hasTeamGrant, isOrganizationOwner] = await Promise.all([
      client.get<{ permission: Permission; user: GitHubAccount }>(
        `${base}/collaborators/${user.login}/permission`,
      ),
      client.list<GitHubAccount>(`${base}/collaborators?affiliation=direct`),
      inOrganization && this.hasTeamGrant(client, base, owner.login, user.login),
      inOrganization && this.isOrganizationOwner(client, owner.login, user.login),
    ]);
    if (!permission) return null;
    // Another account could take over the login between the lookups.
    if (permission.user.id !== user.id) {
      throw new GitHubUnavailableError('The GitHub login changed during the access check.');
    }

    return {
      effective: permission.permission,
      isOwner: owner.id === user.id || isOrganizationOwner,
      hasDirectGrant: directCollaborators.some((collaborator) => collaborator.id === user.id),
      hasTeamGrant,
    };
  }

  private async hasTeamGrant(
    client: RepositoryClient,
    base: string,
    organization: string,
    login: string,
  ): Promise<boolean> {
    const teams = await client.list<{ slug: string }>(`${base}/teams`);
    const memberships = await Promise.all(
      teams.map(({ slug }) =>
        client.get<{ state: string }>(`/orgs/${organization}/teams/${slug}/memberships/${login}`),
      ),
    );
    return memberships.some((membership) => membership?.state === 'active');
  }

  private async isOrganizationOwner(
    client: RepositoryClient,
    organization: string,
    login: string,
  ): Promise<boolean> {
    const membership = await client.get<{ state: string; role: string }>(
      `/orgs/${organization}/memberships/${login}`,
    );
    return membership?.state === 'active' && membership.role === 'admin';
  }
}

/** Without these, GitHub's answers about a user's access cannot be trusted. */
function requirePermissions(client: RepositoryClient, names?: Names): void {
  client.requireAppPermission('administration');
  if (names?.owner.type === 'Organization') client.requireAppPermission('members');
}
