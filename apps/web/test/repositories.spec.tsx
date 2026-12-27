import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DataDisclosure } from '../src/components/data-disclosure.js';
import {
  connectRepository,
  disconnectRepository,
  fetchAvailableRepositories,
  fetchRepositories,
} from '../src/lib/repositories.js';

const api = 'http://api.test';

function stubFetch(status: number, body: object | null = null) {
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) =>
    body ? Response.json(body, { status }) : new Response(null, { status }),
  );
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('repository requests', () => {
  it('sends the selected repository with the session', async () => {
    const fetch = stubFetch(200, {});
    await connectRepository(api, 'acme', 'shop');

    expect(fetch).toHaveBeenCalledWith(`${api}/repositories`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: '{"owner":"acme","name":"shop"}',
    });
  });

  it('shows which GitHub App permission is missing', async () => {
    stubFetch(409, { message: 'The GitHub App needs these permissions: contents (read).' });

    await expect(connectRepository(api, 'acme', 'shop')).rejects.toThrow('contents (read)');
  });

  it.each([
    [401, /sign in again/],
    [404, /administrator/],
    [500, /Try again later/],
    [503, /GitHub could not confirm/],
  ])('explains HTTP %i when connecting', async (status, message) => {
    stubFetch(status);

    await expect(connectRepository(api, 'acme', 'shop')).rejects.toThrow(message);
  });

  it.each([401, 404, 500, 503])('reports a failed disconnection (HTTP %i)', async (status) => {
    stubFetch(status);

    await expect(disconnectRepository(api, 'r1')).rejects.toThrow();
  });

  it('lists the repositories to choose from', async () => {
    const fetch = stubFetch(200, { repositories: [{ owner: 'acme', name: 'shop' }] });

    expect(await fetchAvailableRepositories(api)).toEqual([{ owner: 'acme', name: 'shop' }]);
    expect(fetch).toHaveBeenCalledWith(`${api}/repositories/available`, { credentials: 'include' });
  });

  it('does not show an empty list when loading fails', async () => {
    stubFetch(500);

    await expect(fetchAvailableRepositories(api)).rejects.toThrow(/could not load/);

    await expect(fetchRepositories(api)).rejects.toThrow(/could not load/);
  });
});

// NFR-SEC-006
describe('data disclosure', () => {
  it('covers what is sent, who processes it, retention, and the exceptions', () => {
    const html = renderToStaticMarkup(<DataDisclosure />);

    for (const text of ['Code changes', 'OpenRouter', 'zero data retention', 'training', 'token counts', 'comments on the pull request', '30']) {
      expect(html).toContain(text);
    }
    expect(html).toContain('sends code to an AI provider when it reviews');
    expect(html).not.toContain('not available yet');
  });
});
