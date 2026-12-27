import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OverviewView } from '../src/components/overview-view.js';
import { describeRate, fetchOverview, type Overview } from '../src/lib/overview.js';

const overview: Overview = {
  repositories: [],
  reviews: { completed: 8, partial: 1, failed: 1, cancelled: 2 },
  completionRate: 0.8,
  averageDurationMs: 74_000,
  activeDefects: { critical: 0, high: 2, medium: 1, low: 0 },
  acceptanceRate: null,
  feedback: { published: 0, rated: 0, accepted: 0, rejected: 0, disputed: 0, correct: 0, incorrect: 0, unsure: 0 },
  tokenUsage: [],
  incomplete: false,
};

/** The text that a reader sees, without markup. */
const show = (changes: Partial<Overview> = {}) =>
  renderToStaticMarkup(<OverviewView overview={{ ...overview, ...changes }} />)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');

afterEach(() => vi.unstubAllGlobals());

describe('FR-DASH-001: overview', () => {
  it('does not show an empty overview when loading fails', async () => {
    vi.stubGlobal('fetch', async () => new Response(null, { status: 500 }));
    await expect(fetchOverview('http://api.test')).rejects.toThrow(/could not load/);
  });

  it('shows the totals with their parts', () => {
    const text = show();
    expect(text).toContain('Finished reviews 12 Completed 8 Incomplete 1 Failed 1 Cancelled 2');
    expect(text).toContain('Active defects 3 Critical 0 High 2 Medium 1 Low 0');
    expect(text).toContain('Completion rate 80%');
    expect(text).toContain('Average review time 1 min 14 s');
  });

  it('shows a rate without data as not available', () => {
    expect(show()).toContain('Acceptance rate Not available No finding has a rating yet.');
    expect(show({ completionRate: null })).toContain('Completion rate Not available');
    expect(show({ completionRate: 0, acceptanceRate: 0 })).not.toContain('Not available');
  });

  it('FR-EVAL-002: separates the ratings, and says what the acceptance rate leaves out', () => {
    const feedback = { published: 9, rated: 5, accepted: 2, rejected: 1, disputed: 1, correct: 4, incorrect: 2, unsure: 1 };
    const text = show({ acceptanceRate: 2 / 3, feedback });
    expect(text).toContain('Acceptance rate 66.6% 2 of 3 rated as correct. Not counted: 1 disputed, 1 undecided.');
    expect(text).toContain('Rated findings 5 of 9');
    expect(text).toContain('Correct 4 Incorrect 2 Unsure 1');

    const unsure = { ...feedback, rated: 1, accepted: 0, rejected: 0, disputed: 0, correct: 0, incorrect: 0 };
    expect(show({ feedback: unsure })).toContain('Acceptance rate Not available No clear answers yet. Not counted: 1 undecided.');
    expect(show()).not.toContain('Rated findings');
  });

  it('shows an empty state before the first review has finished', () => {
    const text = show({ reviews: { completed: 0, partial: 0, failed: 0, cancelled: 0 } });
    expect(text).toContain('No review has finished yet.');
    expect(text).not.toContain('Completion rate');
  });

  it('shows token usage per repository, and says when it is incomplete', () => {
    const repository = { id: 'r1', owner: 'acme', name: 'shop' };
    const usage = { repository, inputTokens: 12_345, outputTokens: 678, isIncomplete: false };
    expect(show()).not.toContain('Token usage');
    expect(show({ tokenUsage: [usage] })).toContain('acme/shop 12,345 678');
    expect(show({ tokenUsage: [usage] })).not.toContain('Incomplete:');
    expect(show({ tokenUsage: [{ ...usage, isIncomplete: true }] })).toContain('Incomplete:');
  });

  it('says when some repositories are not counted', () => {
    expect(show({ incomplete: true })).toContain('These numbers may be too low');
  });

  it.each([
    [1, '100%'],
    [0.9996, '99.9%'],
    [0.29, '29%'],
    [2 / 3, '66.6%'],
  ])('never rounds %d up', (rate, text) => {
    expect(describeRate(rate)).toBe(text);
  });
});
