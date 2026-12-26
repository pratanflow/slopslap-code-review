import { afterEach, describe, expect, it, vi } from 'vitest';
import { describeReview, fetchPullRequests, requestReview } from '../src/lib/reviews.js';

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

describe('FR-PR-004: request a review from the dashboard', () => {
  it('loads the pull requests to choose from', async () => {
    stubFetch(200, { pullRequests: [{ number: 7, title: 'Fix checkout' }] });

    expect(await fetchPullRequests(api, 'r1')).toEqual([{ number: 7, title: 'Fix checkout' }]);
  });

  it('sends the selected pull request with the session', async () => {
    const fetch = stubFetch(202, {});
    await requestReview(api, 'r1', 7);

    expect(fetch).toHaveBeenCalledWith(`${api}/repositories/r1/pull-requests/7/reviews`, {
      method: 'POST',
      credentials: 'include',
    });
  });

  it.each([
    [401, /sign in again/],
    [404, /can no longer request/],
    [409, /not a draft/],
    [500, /Try again later/],
    [503, /GitHub could not confirm/],
  ])('explains HTTP %i', async (status, message) => {
    stubFetch(status, { message: 'Only an open pull request that is not a draft can be reviewed.' });

    await expect(requestReview(api, 'r1', 7)).rejects.toThrow(message);
  });

  it.each([
    [{ status: 'queued', isNew: true }, 'Review of #7 at commit abcdef1 requested.'],
    [
      { status: 'queued', isNew: true, isRecovery: true },
      'Retry of #7 at commit abcdef1 requested. Finished files are not reviewed again.',
    ],
    [{ status: 'queued', isNew: false }, 'A review of #7 at commit abcdef1 is already waiting to start.'],
    [{ status: 'running', isNew: false }, 'A review of #7 at commit abcdef1 is already running.'],
  ] as const)('tells a new review from an active one (%j)', (result, text) => {
    expect(describeReview(7, { id: 'x', headSha: 'abcdef1234', isRecovery: false, ...result })).toBe(text);
  });
});
