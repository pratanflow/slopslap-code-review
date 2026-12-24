import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { vi } from 'vitest';

export const WEB_URL = 'http://localhost:3001';

export interface GitHubProfile {
  id: number;
  login: string;
  email: string;
}

export const alice: GitHubProfile = { id: 101, login: 'alice', email: 'alice@example.com' };

/** Answer Better Auth's calls to GitHub as if this user had approved the sign-in. */
function stubGitHub(profile: GitHubProfile): void {
  const replies: Record<string, unknown> = {
    'https://github.com/login/oauth/access_token': {
      access_token: 'ghu_test-access-token',
      refresh_token: 'ghr_test-refresh-token',
      expires_in: 28800,
      token_type: 'bearer',
    },
    'https://api.github.com/user': { ...profile, name: profile.login, avatar_url: null },
    'https://api.github.com/user/emails': [{ email: profile.email, primary: true, verified: true }],
  };
  vi.stubGlobal('fetch', async (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!(url in replies)) throw new Error(`Unexpected request to ${url}`);
    return Response.json(replies[url]);
  });
}

/** Keep the name=value part of each cookie that the response sets. */
export function readCookies(response: request.Response): string {
  const header = (response.headers['set-cookie'] ?? []) as unknown as string[];
  return header.map((cookie) => cookie.split(';')[0]).join('; ');
}

/** Start a sign-in and return GitHub's authorization URL with the browser's cookies. */
export async function startSignIn(app: INestApplication) {
  const response = await request(app.getHttpServer())
    .post('/api/auth/sign-in/social')
    .set('Origin', WEB_URL)
    .send({ provider: 'github', callbackURL: WEB_URL, errorCallbackURL: WEB_URL });
  if (response.status !== 200) throw new Error(`Sign-in did not start: HTTP ${response.status}`);
  return { state: new URL(response.body.url).searchParams.get('state')!, cookies: readCookies(response) };
}

/** Return from GitHub with the given query, as the browser would. */
export function returnFromGitHub(
  app: INestApplication,
  cookies: string,
  query: Record<string, string>,
): request.Test {
  return request(app.getHttpServer())
    .get('/api/auth/callback/github')
    .query(query)
    .set('Cookie', cookies);
}

/** Complete a sign-in. The response sets a session cookie if it succeeded. */
export async function signIn(app: INestApplication, profile: GitHubProfile): Promise<request.Response> {
  stubGitHub(profile);
  const { state, cookies } = await startSignIn(app);
  return returnFromGitHub(app, cookies, { code: 'test-code', state });
}
