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
  /** Repositories that GitHub cannot answer for. */
  failing: number[];
  /** Repositories on which Alice has no grant, whatever the other fields say. */
  withoutGrant: number[];
  /** Repositories that Alice administers, for the list that GitHub returns to her own token. */
  administered: number[];
  /** Repositories that Alice cannot even see on GitHub. */
  invisible: number[];
  /** GitHub has suspended the installation. */
  suspended: boolean;
  /** Pull requests by repository and number, such as "1/7". */
  pullRequests: Record<string, { head: string; title?: string; state?: 'open' | 'closed'; draft?: boolean }>;
  /** The part of GitHub's limit that is left. */
  remaining: number;
  /** The requests so far, without those that GitHub answered as unchanged. */
  counted: string[];
  /** Tokens from before this number no longer work. */
  firstToken: number;
  /** Return this status for every request, as in an outage. */
  outage?: number;
  /** Alice's current login. Only the login "alice" has grants. */
  login: string;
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
    failing: [],
    withoutGrant: [],
    administered: [],
    invisible: [],
    suspended: false,
    pullRequests: {},
    remaining: 1,
    counted: [],
    firstToken: 0,
    appPermissions: {
      metadata: 'read',
      administration: 'read',
      members: 'read',
      contents: 'read',
      pull_requests: 'write',
    },
    login: ALICE.login,
    loginHolderId: ALICE.id,
    otherCollaborators: 0,
    ...overrides,
  };

  let tokens = 0;
  vi.stubGlobal('fetch', async (input: string | URL | Request, init: RequestInit) => {
    if (state.outage) return Response.json({}, { status: state.outage });
    const url = new URL(input instanceof Request ? input.url : input);
    const notFound = Response.json({}, { status: 404 });

    if (url.pathname === '/login/oauth/access_token') {
      return Response.json({ access_token: 'ghu_renewed', refresh_token: 'ghr_renewed', expires_in: 28800 });
    }
    if (url.pathname.startsWith('/user/installations')) {
      // Only a user's own token makes GitHub leave out what that user cannot see.
      if (!new Headers(init.headers).get('authorization')?.startsWith('Bearer ghu_')) {
        throw new Error('Expected a user token');
      }
      if (url.pathname === '/user/installations') {
        return Response.json({
          installations: page([{ id: 555, suspended_at: state.suspended ? '2026-01-01T00:00:00Z' : null }], url),
        });
      }
      const repositories = state.installed.filter((id) => !state.invisible.includes(id)).map((id) => ({
        id,
        name: `repo-${id}`,
        owner: { login: ORG },
        permissions: { admin: state.administered.includes(id) },
      }));
      return Response.json({ repositories: page(repositories, url) });
    }

    if (url.pathname.endsWith('/access_tokens')) {
      const { repository_ids: ids, repositories: names } = JSON.parse(String(init.body));
      const id = ids?.[0] ?? toId(names[0]);
      if (state.failing.includes(id)) return Response.json({}, { status: 500 });
      return state.installed.includes(id)
        ? Response.json({ token: `test-${++tokens}`, permissions: state.appPermissions }, { status: 201 })
        : Response.json({}, { status: 422 });
    }
    const pulls = /^\/repositories\/(\d+)\/pulls$/.exec(url.pathname);
    if (pulls) {
      if (url.searchParams.get('state') !== 'open') throw new Error('Expected open pull requests only');
      const open = Object.entries(state.pullRequests)
        .filter(([key, pull]) => key.startsWith(`${pulls[1]}/`) && pull.state !== 'closed')
        .map(([key, { title = '', draft = false, head }]) => {
          return { number: Number(key.split('/')[1]), title, draft, head: { sha: head } };
        });
      const headers = new Headers(init.headers);
      const token = headers.get('authorization')!;
      if (Number(token.split('-')[1]) <= state.firstToken) return Response.json({}, { status: 401 });
      const items = page(open, url);
      // Like GitHub, recognize an unchanged answer only for the same token.
      const etag = `"${token.split(' ')[1]}:${JSON.stringify(items)}"`;
      const limits = { etag, 'x-ratelimit-limit': '5000', 'x-ratelimit-remaining': String(5000 * state.remaining) };
      if (headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers: limits });
      state.counted.push(url.pathname);
      return Response.json(items, { headers: limits });
    }
    const pull = /^\/repositories\/(\d+)\/pulls\/(\d+)$/.exec(url.pathname);
    if (pull) {
      const found = state.pullRequests[`${pull[1]}/${pull[2]}`];
      if (!found) return notFound;
      return Response.json({ state: found.state ?? 'open', draft: found.draft ?? false, head: { sha: found.head }, base: { sha: 'base' } });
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
    if (url.pathname === `/user/${ALICE.id}`) return Response.json({ ...ALICE, login: state.login });
    if (state.login !== ALICE.login && url.pathname.endsWith(`/${state.login}/permission`)) return notFound;
    if (state.login !== ALICE.login && url.pathname.endsWith(`/memberships/${state.login}`)) return notFound;
    if (url.pathname.endsWith('/collaborators/alice/permission')) {
      return Response.json({ permission: state.effective, user: { ...ALICE, id: state.loginHolderId } });
    }
    if (url.pathname.endsWith('/collaborators')) {
      if (url.searchParams.get('affiliation') !== 'direct') throw new Error('Expected direct grants only');
      const others = Array.from({ length: state.otherCollaborators }, (_, i) => ({ id: 1000 + i }));
      const hasGrant = state.direct && !state.withoutGrant.includes(toId(url.pathname.split('/')[3]));
      return Response.json(page(hasGrant ? [...others, ALICE] : others, url));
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
