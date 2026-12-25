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
    appPermissions: {
      metadata: 'read',
      administration: 'read',
      members: 'read',
      contents: 'read',
      pull_requests: 'write',
    },
    loginHolderId: ALICE.id,
    otherCollaborators: 0,
    ...overrides,
  };

  vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
    if (state.outage) return Response.json({}, { status: state.outage });
    const url = new URL(input);
    const notFound = Response.json({}, { status: 404 });

    if (url.pathname.endsWith('/access_tokens')) {
      const { repository_ids: ids, repositories: names } = JSON.parse(String(init.body));
      const id = ids?.[0] ?? toId(names[0]);
      return state.installed.includes(id)
        ? Response.json({ token: 'test', permissions: state.appPermissions }, { status: 201 })
        : Response.json({}, { status: 422 });
    }
    const byName = /^\/repos\/acme\/(repo-\d+)(\/installation)?$/.exec(url.pathname);
    if (byName?.[2]) {
      return state.installed.includes(toId(byName[1]))
        ? Response.json({ id: 555, permissions: state.appPermissions })
        : notFound;
    }
    const byId = /^\/repositories\/(\d+)$/.exec(url.pathname);
    if (byName || byId) {
      const id = byId ? Number(byId[1]) : toId(byName![1]);
      return Response.json({
        id,
        name: `repo-${id}`,
        owner: { id: 900, login: ORG, type: 'Organization' },
      });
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

/** The fake names repository 1 "repo-1". */
function toId(name = ''): number {
  return Number(name.slice('repo-'.length));
}

function page<T>(items: T[], url: URL): T[] {
  const size = Number(url.searchParams.get('per_page'));
  const start = (Number(url.searchParams.get('page')) - 1) * size;
  return items.slice(start, start + size);
}
