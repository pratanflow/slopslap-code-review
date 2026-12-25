import { Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import type { Repository } from '../generated/prisma/client.js';
import { GitHubApp, GitHubUnavailableError, type RepositoryClient } from '../github/github-app.js';
import { type AccessEvidence, decideAccess, type Permission } from './decide-access.js';

type RepositoryIdentity = Pick<Repository, 'installationId' | 'githubId'>;

interface GitHubAccount {
  id: number;
  login: string;
  type: string;
}

// Asks GitHub on every call and never caches, so a revoked grant stops working on the next request.
@Injectable()
export class RepositoryAccess {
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
    const client = await this.github.openRepository(installationId, { repository_ids: [Number(githubId)] });
    if (!client) return null;
    client.requireAppPermission('administration');

    // Names can change, so look up the current ones by ID.
    const [user, repo] = await Promise.all([
      client.get<GitHubAccount>(`/user/${githubUserId}`),
      client.get<{ name: string; owner: GitHubAccount }>(`/repositories/${githubId}`),
    ]);
    if (!user || !repo) return null;

    const { owner } = repo;
    const base = `/repos/${owner.login}/${repo.name}`;
    const inOrganization = owner.type === 'Organization';
    if (inOrganization) client.requireAppPermission('members');
    const [permission, directCollaborators, hasTeamGrant, isOrganizationOwner] = await Promise.all([
      client.get<{ permission: Permission; user: GitHubAccount }>(
        `${base}/collaborators/${user.login}/permission`,
      ),
      client.list<GitHubAccount>(`${base}/collaborators?affiliation=direct`),
      inOrganization && this.hasTeamGrant(client, base, owner.login, user.login),
      inOrganization && this.isOrganizationOwner(client, owner.login, user.login),
    ]);
    if (!permission) return null;
    // Another account could take over the login between the two lookups.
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
