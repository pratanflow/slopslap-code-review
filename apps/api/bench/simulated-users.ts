import { createHmac, randomUUID } from 'node:crypto';
import { installationOf } from './simulated-github.js';
import type { PullRequest } from './simulated-services.js';

/** Sign in like a browser, and return the cookies. */
export async function signIn(apiUrl: string, webUrl: string, user: number): Promise<string> {
  const read = (response: Response) => response.headers.getSetCookie().map((cookie) => cookie.split(';')[0]).join('; ');
  const started = await fetch(`${apiUrl}/api/auth/sign-in/social`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: webUrl },
    body: JSON.stringify({ provider: 'github', callbackURL: webUrl }),
  });
  const { url } = (await started.json()) as { url: string };
  const query = new URLSearchParams({ code: String(user), state: new URL(url).searchParams.get('state')! });
  const callback = `${apiUrl}/api/auth/callback/github?${query}`;
  return read(await fetch(callback, { headers: { cookie: read(started) }, redirect: 'manual' }));
}

/** Create the request with which GitHub reports an event of a pull request. */
export function createEvent({ repository, number }: PullRequest, action: string, secret: string) {
  const installation = { id: installationOf(repository) };
  const body = JSON.stringify({ action, number, repository: { id: repository }, installation });
  const headers = {
    ...{ 'content-type': 'application/json', 'x-github-event': 'pull_request', 'x-github-delivery': randomUUID() },
    'x-hub-signature-256': `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`,
  };
  return { method: 'POST', headers, body };
}
