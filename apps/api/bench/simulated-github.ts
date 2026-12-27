import { vi } from 'vitest';

export const USERS = 100;
export const REPOSITORIES = 200;
/** Each organization has its own installation of the App. */
const PER_ORGANIZATION = 5;
/** What a small request to api.github.com took from the development container: about 100 ms, sometimes more. */
const FASTEST_MS = 80;
const MEAN_EXTRA_MS = 30;

type Permission = 'read' | 'write' | 'admin';

export const userId = (user: number) => 1000 + user;
export const installationOf = (repository: number) => Math.ceil(repository / PER_ORGANIZATION);

/** Most users have access to 5 repositories, and every tenth to 20. They administer the first two. */
export function grantsOf(user: number): Map<number, Permission> {
  const total = user % 10 === 0 ? 20 : 5;
  const levels: Permission[] = ['admin', 'admin', 'write', 'write', 'read'];
  return new Map(
    Array.from({ length: total }, (_, index) => [((user * 2 + index * 7) % REPOSITORIES) + 1, levels[index] ?? 'read']),
  );
}

export const waitLikeGitHub = () =>
  new Promise<void>((resolve) => setTimeout(resolve, FASTEST_MS - MEAN_EXTRA_MS * Math.log(1 - Math.random())));

/** Answer like GitHub, with its delay. It counts the requests, because GitHub limits them. */
export function simulateGitHub() {
  const state = { requests: 0 };
  const real = globalThis.fetch;
  vi.stubGlobal('fetch', async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (!url.hostname.endsWith('github.com')) return real(input, init);
    state.requests++;
    await waitLikeGitHub();
    const token = new Headers(input instanceof Request ? input.headers : init.headers).get('authorization') ?? '';
    const answer = reply(url, Number(/ghu_(\d+)/.exec(token)?.[1]), init);
    return answer === null ? Response.json({}, { status: 404 }) : Response.json(answer, { status: init.method === 'POST' ? 201 : 200 });
  });
  return state;
}

/** Answer questions about users, permissions, and repositories. */
export function reply(url: URL, caller: number, init: RequestInit): unknown {
  const path = url.pathname;
  const page = <T>(items: T[]) => {
    const size = Number(url.searchParams.get('per_page') ?? 30);
    const start = (Number(url.searchParams.get('page') ?? 1) - 1) * size;
    return items.slice(start, start + size);
  };
  const describeUser = (user: number) => ({ id: userId(user), login: `user-${user}`, type: 'User' });
  const describeRepository = (id: number) => ({
    id,
    name: `repo-${id}`,
    owner: { id: 9000 + installationOf(id), login: `org-${installationOf(id)}`, type: 'Organization' },
  });
  const parse = (pattern: RegExp) => pattern.exec(path)?.slice(1).map(Number);
  let ids: number[] | undefined;

  if (path === '/login/oauth/access_token') {
    const code = new URLSearchParams(String(init.body)).get('code');
    return { access_token: `ghu_${code}`, refresh_token: `ghr_${code}`, expires_in: 28_800, token_type: 'bearer' };
  }
  if (path === '/user') return { ...describeUser(caller), name: `user-${caller}`, avatar_url: null };
  if (path === '/user/emails') return [{ email: `user-${caller}@example.com`, primary: true, verified: true }];
  if (path === '/user/installations') {
    const installations = new Set([...grantsOf(caller).keys()].map(installationOf));
    return { installations: page([...installations].map((id) => ({ id, suspended_at: null }))) };
  }
  if ((ids = parse(/^\/user\/installations\/(\d+)\/repositories$/))) {
    const granted = [...grantsOf(caller)].filter(([id]) => installationOf(id) === ids![0]);
    return {
      repositories: page(granted.map(([id, level]) => ({ ...describeRepository(id), permissions: { admin: level === 'admin' } }))),
    };
  }
  if (path.endsWith('/access_tokens')) {
    const read = { metadata: 'read', administration: 'read', members: 'read', contents: 'read' };
    return { token: 'installation', permissions: { ...read, pull_requests: 'write' } };
  }
  if ((ids = parse(/^\/repositories\/(\d+)$/))) return describeRepository(ids[0]!);
  if ((ids = parse(/^\/user\/(\d+)$/))) return describeUser(ids[0]! - 1000);
  if ((ids = parse(/\/repo-(\d+)\/collaborators\/user-(\d+)\/permission$/))) {
    return { permission: grantsOf(ids[1]!).get(ids[0]!) ?? 'none', user: describeUser(ids[1]!) };
  }
  // Every grant comes from the team of its repository, which takes one more request than a direct grant.
  if (path.endsWith('/collaborators')) return [];
  if ((ids = parse(/\/repo-(\d+)\/teams$/))) return page([{ slug: `team-${ids[0]}` }]);
  if ((ids = parse(/\/teams\/team-(\d+)\/memberships\/user-(\d+)$/))) {
    return grantsOf(ids[1]!).has(ids[0]!) ? { state: 'active' } : null;
  }
  if (path.includes('/memberships/')) return { state: 'active', role: 'member' };
  throw new Error(`Unexpected request to ${url}`);
}
