import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchUser, signOut, startSignIn } from '../src/lib/session.js';

const api = 'http://api.test';

function stubFetch(response: Response) {
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) => response);
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('session requests', () => {
  it('returns the signed-in user', async () => {
    const fetch = stubFetch(Response.json({ id: 'u1', name: 'alice', isOperator: false }));

    expect(await fetchUser(api)).toEqual({ id: 'u1', name: 'alice', isOperator: false });
    expect(fetch).toHaveBeenCalledWith(`${api}/me`, { credentials: 'include' });
  });

  it('treats 401 as signed out, but not a server error', async () => {
    stubFetch(new Response(null, { status: 401 }));
    expect(await fetchUser(api)).toBeNull();

    stubFetch(new Response(null, { status: 500 }));
    await expect(fetchUser(api)).rejects.toThrow(/500/);
  });

  it('returns the GitHub address when sign-in starts', async () => {
    stubFetch(Response.json({ url: 'https://github.com/login/oauth/authorize' }));

    expect(await startSignIn(api, 'http://web.test')).toBe('https://github.com/login/oauth/authorize');
  });

  it('reports a failed sign-out', async () => {
    stubFetch(new Response(null, { status: 500 }));

    await expect(signOut(api)).rejects.toThrow(/500/);
  });
});
