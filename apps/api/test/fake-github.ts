import { vi } from 'vitest';

const ORG = 'acme';
const ALICE = { id: 101, login: 'alice', type: 'User' };

/** What the fake GitHub reports. Change a field during a test to simulate a change on GitHub. */
export interface GitHubState {
  effective: 'none' | 'read' | 'write' | 'admin';
  direct: boolean;
  /** Alice belongs to the team "reviewers", which was added to the repository. */
  team: boolean;
  organizationOwner: boolean;
  /** Repositories that the App can access. */
  installed: number[];
  appPermissions: Record<string, string>;
  /** Return this status for every request, as in an outage. */
  outage?: number;
  /** The account that holds the login "alice" when GitHub reports the permission. */
  loginHolderId: number;
  /** Direct collaborators listed before Alice. */
  otherCollaborators: number;
}

/** Replace GitHub's API with scripted replies about Alice's access to acme's repositories. */
export function stubRepositoryAccess(overrides: Partial<GitHubState> = {}): GitHubState {
  const state: GitHubState = {
    effective: 'read',
    direct: false,
    team: false,
    organizationOwner: false,
    installed: [1],
    appPermissions: { metadata: 'read', administration: 'read', members: 'read' },
    loginHolderId: ALICE.id,
    otherCollaborators: 0,
    ...overrides,
  };

  vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
    if (state.outage) return Response.json({}, { status: state.outage });
    const url = new URL(input);
    const notFound = Response.json({}, { status: 404 });

    if (url.pathname.endsWith('/access_tokens')) {
      const [id] = JSON.parse(String(init.body)).repository_ids;
      return state.installed.includes(id)
        ? Response.json({ token: 'test', permissions: state.appPermissions }, { status: 201 })
        : Response.json({}, { status: 422 });
    }
    if (url.pathname.startsWith('/repositories/')) {
      const name = `repo-${url.pathname.split('/')[2]}`;
      return Response.json({ name, owner: { id: 900, login: ORG, type: 'Organization' } });
    }
    if (url.pathname === `/user/${ALICE.id}`) return Response.json(ALICE);
    if (url.pathname.endsWith('/collaborators/alice/permission')) {
      return Response.json({ permission: state.effective, user: { ...ALICE, id: state.loginHolderId } });
    }
    if (url.pathname.endsWith('/collaborators')) {
      if (url.searchParams.get('affiliation') !== 'direct') throw new Error('Expected direct grants only');
      const others = Array.from({ length: state.otherCollaborators }, (_, i) => ({ id: 1000 + i }));
      return Response.json(page(state.direct ? [...others, ALICE] : others, url));
    }
    if (url.pathname.endsWith('/teams')) return Response.json(page([{ slug: 'reviewers' }], url));
    if (url.pathname === `/orgs/${ORG}/teams/reviewers/memberships/alice`) {
      return state.team ? Response.json({ state: 'active' }) : notFound;
    }
    if (url.pathname === `/orgs/${ORG}/memberships/alice`) {
      return Response.json({ state: 'active', role: state.organizationOwner ? 'admin' : 'member' });
    }
    throw new Error(`Unexpected request to ${url}`);
  });
  return state;
}

function page<T>(items: T[], url: URL): T[] {
  const size = Number(url.searchParams.get('per_page'));
  const start = (Number(url.searchParams.get('page')) - 1) * size;
  return items.slice(start, start + size);
}
