import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FindingFeedback } from '../src/components/finding-feedback.js';
import { type Feedback, saveDismissal, saveRating } from '../src/lib/ratings.js';
import type { Finding } from '../src/lib/reports.js';

const api = 'http://api.test';
const none: Feedback = { correct: 0, incorrect: 0, unsure: 0, own: null };
const target = { apiUrl: api, repositoryId: 'r1', onChanged: () => {} };

function stubFetch(status: number, body: object = {}) {
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) => Response.json(body, { status }));
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

afterEach(() => vi.unstubAllGlobals());

describe('FR-FEEDBACK-001: rating requests', () => {
  it('saves and withdraws the rating of one finding', async () => {
    const fetch = stubFetch(200, none);
    const rating = { verdict: 'correct' as const, flags: [], note: null };

    expect(await saveRating(api, 'r1', 'f1', rating)).toEqual(none);
    expect(fetch).toHaveBeenLastCalledWith(`${api}/repositories/r1/findings/f1/rating`, {
      method: 'PUT',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: '{"verdict":"correct","flags":[],"note":null}',
    });
    await saveRating(api, 'r1', 'f1', null);
    expect(fetch).toHaveBeenLastCalledWith(`${api}/repositories/r1/findings/f1/rating`, { method: 'DELETE', credentials: 'include' });
  });

  it.each([
    [401, /sign in again/],
    [404, /no longer rate/],
    [500, /could not be saved/],
  ])('explains HTTP %i', async (status, message) => {
    stubFetch(status);
    await expect(saveRating(api, 'r1', 'f1', null)).rejects.toThrow(message);
  });
});

describe('FR-FEEDBACK-002: dismissal requests', () => {
  it('dismisses and restores one finding', async () => {
    const fetch = stubFetch(200);
    await saveDismissal(api, 'r1', 'f1', { note: 'Intended.' });
    expect(fetch).toHaveBeenLastCalledWith(
      `${api}/repositories/r1/findings/f1/dismissal`,
      expect.objectContaining({ method: 'PUT', body: '{"note":"Intended."}' }),
    );
    await saveDismissal(api, 'r1', 'f1', null);
    expect(fetch).toHaveBeenLastCalledWith(`${api}/repositories/r1/findings/f1/dismissal`, { method: 'DELETE', credentials: 'include' });
  });

  it.each([
    [404, /no longer change/],
    [500, /could not be changed/],
  ])('explains HTTP %i', async (status, message) => {
    stubFetch(status);
    await expect(saveDismissal(api, 'r1', 'f1', null)).rejects.toThrow(message);
  });
});

describe('FR-FEEDBACK-001: ratings in the report', () => {
  const show = (feedback: Feedback, options: { canRate?: boolean; severity?: 'high' | null } = {}) => {
    const { canRate = true, severity = 'high' } = options;
    const finding = { id: 'f1', severity, feedback } as Finding;
    return renderToStaticMarkup(<FindingFeedback finding={finding} target={canRate ? target : undefined} />);
  };

  it('asks a user who can rate, and shows only the totals to others', () => {
    expect(show(none)).toContain('Is this finding correct?');
    expect(show(none, { canRate: false })).toBe('');
    const html = show({ ...none, correct: 2, unsure: 1 }, { canRate: false });
    expect(html).toContain('All ratings: 2 correct, 1 unsure');
    expect(html).not.toContain('<button');
  });

  it('shows the own rating with ways to change and withdraw it, and its note as plain text', () => {
    const own = { verdict: 'incorrect' as const, flags: ['wrongSeverity' as const], note: '<b>No</b>' };
    const html = show({ ...none, incorrect: 1, own });
    for (const text of ['Your rating:', 'Incorrect', 'Wrong severity', 'Change', 'Withdraw', '&lt;b&gt;No']) expect(html).toContain(text);
    expect(html).not.toContain('Is this finding correct?');
  });
});
