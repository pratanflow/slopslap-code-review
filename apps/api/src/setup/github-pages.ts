import { type BackendConfig, signAppJwt } from '@slopslap/backend';

const API = 'https://api.github.com';
const TIMEOUT_MS = 10 * 1000;

/**
 * Find the page on GitHub where the operator changes the App. GitHub offers no other way to add a callback address. Null
 * if GitHub does not answer.
 */
export async function findAppPage({ githubAppId, githubAppPrivateKey }: BackendConfig): Promise<string | null> {
  const app = await ask(`/app`, { authorization: `Bearer ${signAppJwt(githubAppId, githubAppPrivateKey)}` });
  if (!app?.slug || !app.owner?.login) return null;
  const account = app.owner.type === 'Organization' ? `/organizations/${encodeURIComponent(app.owner.login)}` : '';
  return `https://github.com${account}/settings/apps/${encodeURIComponent(app.slug)}`;
}

/** Find a person by the name on GitHub. Undefined if GitHub does not answer, and null if there is nobody. */
export async function findPerson(login: string): Promise<{ githubId: string; login: string } | null | undefined> {
  const user = await ask(`/users/${encodeURIComponent(login)}`, {});
  if (!user) return user;
  return user.type === 'User' && user.id && user.login ? { githubId: String(user.id), login: user.login } : null;
}

interface Answer {
  id?: number;
  login?: string;
  type?: string;
  slug?: string;
  owner?: { login?: string; type?: string };
}

async function ask(path: string, headers: Record<string, string>): Promise<Answer | null | undefined> {
  try {
    const response = await fetch(`${API}${path}`, {
      headers: { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', ...headers },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.status === 404) return null;
    return response.ok ? ((await response.json()) as Answer) : undefined;
  } catch {
    return undefined;
  }
}
