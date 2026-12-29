import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Dashboard } from '../src/components/dashboard.js';
import { OverviewView } from '../src/components/overview-view.js';
import { RepositoryTable } from '../src/components/repository-table.js';
import { WorkspaceContext } from '../src/components/workspace.js';
import { describeRate, fetchOverview, type Overview, type RecentReview, type RepositoryState, sortByUrgency } from '../src/lib/overview.js';

const overview: Overview = {
  repositories: [],
  recentReviews: [],
  reviews: { completed: 8, partial: 1, failed: 1, cancelled: 2 },
  completionRate: 0.8,
  averageDurationMs: 74_000,
  activeDefects: { critical: 0, high: 2, medium: 1, low: 0 },
  acceptanceRate: null,
  feedback: { published: 0, rated: 0, accepted: 0, rejected: 0, disputed: 0, correct: 0, incorrect: 0, unsure: 0 },
  tokenUsage: [],
  incomplete: false,
};

const none = { critical: 0, high: 0, medium: 0, low: 0 };
const review: RecentReview = {
  ...{ id: 'v1', repositoryId: 'r1', pullRequest: 42, headSha: 'abcdef1234', status: 'completed' },
  ...{ isPublishing: false, isCurrent: true, createdAt: '2027-01-01T10:00:00Z', finishedAt: '2027-01-01T10:01:00Z' },
  counts: { defects: 2, advisories: 0, unresolved: 0, dismissed: 0 },
};
const shop: RepositoryState = { id: 'r1', owner: 'acme', name: 'shop', permission: 'read', activeDefects: none, latestReview: null };

/** The text that a reader sees, without markup. */
const read = (element: React.ReactElement) =>
  renderToStaticMarkup(element)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');
const show = (changes: Partial<Overview> = {}) => read(<OverviewView overview={{ ...overview, ...changes }} />);
const dashboard = (changes: Partial<Overview>) => (
  <WorkspaceContext
    value={{ apiUrl: '', hasSessionFailed: false, refreshOverview: () => {}, overview: { ...overview, repositories: [shop], ...changes } }}
  >
    <Dashboard />
  </WorkspaceContext>
);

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
    const table = (tokenUsage: Overview['tokenUsage']) => read(<RepositoryTable repositories={[shop]} tokenUsage={tokenUsage} />);
    expect(table([])).not.toContain('Tokens');
    expect(table([usage])).toMatch(/acme\/shop .*12,345 \/ 678/);
    expect(table([usage])).not.toContain('Incomplete:');
    expect(table([{ ...usage, isIncomplete: true }])).toContain('Incomplete:');
  });

  it('puts the repository with the worst defects first', () => {
    const billing = { ...shop, id: 'r2', name: 'billing' };
    const worst = { ...shop, id: 'r3', name: 'worst', activeDefects: { ...none, critical: 1 } };
    const many = { ...shop, id: 'r4', name: 'many', activeDefects: { ...none, medium: 9 } };
    expect(sortByUrgency([shop, many, billing, worst]).map(({ name }) => name)).toEqual(['worst', 'many', 'billing', 'shop']);
  });

  it('does not call a repository clean that was never reviewed', () => {
    const table = (state: Partial<RepositoryState>) => read(<RepositoryTable repositories={[{ ...shop, ...state }]} tokenUsage={[]} />);
    expect(table({})).toContain('Not reviewed yet');
    expect(table({ latestReview: review })).toContain('None known');
    expect(table({ latestReview: review, activeDefects: { ...none, high: 2, low: 1 } })).toMatch(/2 high .*1 low .*Completed · #42/);
  });

  it('leads from a recent review straight to its report', () => {
    const element = dashboard({ recentReviews: [review] });
    expect(read(element)).toContain('acme/shop #42');
    expect(renderToStaticMarkup(element)).toContain('href="/repositories/r1/reviews/v1"');
  });

  it('says when some repositories are not counted', () => {
    expect(read(dashboard({ incomplete: true }))).toContain('the numbers may be too low');
    expect(read(dashboard({}))).not.toContain('may be too low');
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
