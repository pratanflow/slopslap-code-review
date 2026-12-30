import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReportSkeleton } from '../src/components/skeletons.js';
import { LoadStatus } from '../src/components/load-status.js';
import { ReportView } from '../src/components/report-view.js';
import { ReviewTable } from '../src/components/review-table.js';
import {
  describeDuration,
  fetchReview,
  fetchReviews,
  type Finding,
  type ListedReview,
  matchesFilter,
  type Report,
  isChanging,
  type ReviewDetails,
} from '../src/lib/reports.js';
import { AccessError, RequestError, SignedOutError } from '../src/lib/request.js';

const api = 'http://api.test';

afterEach(() => {
  vi.unstubAllGlobals();
});

/** The text that a reader sees, without markup. */
const textOf = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

const base = {
  id: 'v1',
  pullRequest: 7,
  headSha: 'abcdef1234567890',
  status: 'completed' as const,
  isPublishing: false,
  isCurrent: true,
  createdAt: '2027-01-01T10:00:00.000Z',
  finishedAt: '2027-01-01T10:01:30.000Z',
};
const finding: Finding = {
  id: 'f1',
  kind: 'defect',
  category: 'edge-case',
  severity: 'high',
  location: { path: 'src/a b.ts', startLine: 5, endLine: 6 },
  claim: 'Divides by zero.',
  trigger: 'The cart is empty.',
  consequence: 'The request fails.',
  evidence: [{ path: 'src/cart.ts', startLine: 2, endLine: 2, observation: 'Returns 0.' }],
  question: null,
  feedback: { correct: 0, incorrect: 0, unsure: 0, own: null },
  dismissal: null,
  recording: null,
};
const report: Report = { filesTotal: 2, filesReviewed: 2, gaps: [], defects: [], advisories: [], unresolved: [], dismissed: [], recording: null };

const renderReport = (review: Partial<ReviewDetails> = {}, changes: Partial<Report> | null = {}) =>
  renderToStaticMarkup(
    <ReportView
      apiUrl={api}
      repositoryId="r1"
      review={{ ...base, repository: { owner: 'acme', name: 'shop', permission: 'read' }, report: changes && { ...report, ...changes }, ...review }}
    />,
  );
const renderForWriter = (changes: Partial<Report>) =>
  renderToStaticMarkup(
    <ReportView
      apiUrl={api}
      repositoryId="r1"
      review={{ ...base, repository: { owner: 'acme', name: 'shop', permission: 'write' }, report: { ...report, ...changes } }}
      target={{ apiUrl: api, repositoryId: 'r1', onChanged: () => {} }}
    />,
  );
const renderRow = (changes: Partial<ListedReview>) =>
  textOf(renderToStaticMarkup(<ReviewTable repositoryId="r1" reviews={[{ ...base, counts: null, ...changes }]} />));

describe('FR-DASH-002: review history', () => {
  it('names the pull request, revision, status, duration, and counts', () => {
    const text = renderRow({ counts: { defects: 1, unresolved: 0, advisories: 2, dismissed: 3 } });

    for (const part of ['#7', 'abcdef1', 'Completed', 'Current', '1 confirmed defect', '2 advisories', '3 dismissed', 'took 1 min 30 s']) {
      expect(text).toContain(part);
    }
  });

  it('never calls an older result current', () => {
    expect(renderRow({ isCurrent: false })).not.toContain('Current');
  });

  it.each([
    ['queued', 'Waiting', 'No report yet'],
    ['running', 'Running', 'No report yet'],
    ['failed', 'Failed', 'No report'],
    ['cancelled', 'Cancelled', 'No report'],
  ] as const)('shows a %s review without zeros', (status, label, note) => {
    const text = renderRow({ status, isCurrent: false });
    expect(text).toContain(label);
    expect(text).toContain(note);
    expect(text).not.toContain('defect');
  });

  it('filters by progress, defects, and missing results', () => {
    const found = { defects: 1, unresolved: 0, advisories: 0, dismissed: 0 };
    const filtersOf = (changes: Partial<ListedReview>) =>
      (['all', 'active', 'defects', 'unfinished'] as const).filter((filter) =>
        matchesFilter({ ...base, counts: null, ...changes }, filter),
      );

    expect(filtersOf({ status: 'running' })).toEqual(['all', 'active']);
    expect(filtersOf({ counts: found })).toEqual(['all', 'defects']);
    expect(filtersOf({ status: 'partial', counts: found })).toEqual(['all', 'defects', 'unfinished']);
    expect(filtersOf({ status: 'failed' })).toEqual(['all', 'unfinished']);
    expect(filtersOf({ status: 'cancelled' })).toEqual(['all']);
  });

  it('describes durations', () => {
    const after = (seconds: number) =>
      describeDuration({ ...base, finishedAt: new Date(Date.parse(base.createdAt) + seconds * 1000).toISOString() });
    expect([after(42), after(60), after(3720)]).toEqual(['42 s', '1 min 0 s', '1 h 2 min']);
    expect(describeDuration({ ...base, finishedAt: null })).toBeNull();
  });
});

describe('FR-DASH-002: one report', () => {
  it('shows a defect with its evidence, linked to the reviewed revision', () => {
    const html = renderReport({}, { defects: [finding] });

    expect(html).toContain('https://github.com/acme/shop/blob/abcdef1234567890/src/a%20b.ts#L5-L6');
    expect(html).toContain('https://github.com/acme/shop/blob/abcdef1234567890/src/cart.ts#L2"');
    for (const part of ['High', 'Divides by zero.', 'The cart is empty.', 'The request fails.', 'Returns 0.']) {
      expect(textOf(html)).toContain(part);
    }
  });

  it('FR-VERIFY-003: shows the recording of a defect, and how it was made', () => {
    const recording = {
      isReproduced: true,
      checks: [
        { label: 'Opens', expected: 'yes', actual: 'yes', isMet: true },
        { label: 'Pays once', expected: '1', actual: '2', isMet: false },
      ],
      script: "await click('Pay', 2);",
      stubs: [{ specifier: 'stripe', code: 'export {}' }],
    };
    const html = renderReport({}, { defects: [{ ...finding, recording }] });
    expect(html).toContain('src="http://api.test/repositories/r1/findings/f1/recording/video.webm"');
    expect(html).toContain('poster="http://api.test/repositories/r1/findings/f1/recording/image.png"');
    expect(html).toContain('aria-label="Recording. Pays once: expected 1, observed 2"');
    for (const part of ['Reproduced in a test.', 'Pays once: expected 1, observed 2', 'The AI wrote the script', 'stripe']) {
      expect(textOf(html)).toContain(part);
    }

    const checks = [{ label: 'Pays once', expected: '1', actual: '1', isMet: true }];
    const missed = renderReport({}, { defects: [{ ...finding, recording: { ...recording, isReproduced: false, checks } }] });
    expect(textOf(missed)).toContain('Did not happen in a test.');
    expect(renderReport({}, { defects: [finding] })).not.toContain('<video');
  });

  it('puts the most severe defects first', () => {
    const defects = (['low', 'critical', 'high'] as const).map((severity) => ({
      ...finding,
      id: severity,
      severity,
      claim: `Claim ${severity}.`,
    }));
    const claims = textOf(renderReport({}, { defects })).match(/Claim \w+/g);
    expect(claims).toEqual(['Claim critical', 'Claim high', 'Claim low']);
  });

  it('separates open questions and advisories from defects', () => {
    const text = textOf(
      renderReport(
        {},
        {
          unresolved: [{ ...finding, id: 'f2', claim: 'Maybe wrong.', question: 'Who calls this?' }],
          advisories: [{ ...finding, id: 'f3', kind: 'advisory', severity: null, claim: 'Long function.' }],
        },
      ),
    );
    const order = ['None found.', 'Needs human verification', 'Maybe wrong.', 'Who calls this?', 'Optional advisories', 'Long function.'];
    const positions = order.map((part) => text.indexOf(part));
    expect(positions).not.toContain(-1);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });

  it('says what was not reviewed, apart from what had less context', () => {
    const text = textOf(
      renderReport(
        { status: 'partial' },
        {
          filesReviewed: 1,
          gaps: [
            { path: 'big.ts', text: 'Too large', specifier: null, isReviewed: false },
            { path: 'a.ts', text: 'Import missing', specifier: './gen', isReviewed: true },
          ],
        },
      ),
    );
    expect(text).toMatch(/The review is incomplete\. 1 of 2 reviewable files reviewed\./);
    expect(text).toMatch(/The rest of the change may contain defects/);
    expect(text).toMatch(/Not reviewed.*big\.ts.*Too large.*less context.*a\.ts.*Import missing.*\.\/gen/);
  });

  it('warns that an older report is not current', () => {
    expect(textOf(renderReport({ isCurrent: false }))).toContain('This is not the current report.');
    expect(textOf(renderReport())).not.toContain('This is not the current report.');
  });

  it.each([
    [{ status: 'failed' as const }, /failed before it had a result/],
    [{ status: 'running' as const }, /is running/],
    [{ status: 'queued' as const }, /waits for its turn/],
    [{ status: 'queued' as const, isPublishing: true }, /once its summary is on GitHub/],
    [{ status: 'cancelled' as const }, /was cancelled/],
  ])('explains why there is no report: %o', (review, reason) => {
    const text = textOf(renderReport({ ...review, isCurrent: false }, null));
    expect(text).toMatch(reason);
    expect(text).not.toMatch(/Confirmed defects|None found/);
  });

  it('shows text from the model as plain text', () => {
    const html = renderReport({}, { defects: [{ ...finding, claim: '<img src=x onerror=alert(1)>' }] });
    expect(html).not.toContain('<img');
  });
});

describe('FR-AUTH-002: end of access', () => {
  const stub = (status: number) =>
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status })));

  it.each([
    [401, SignedOutError],
    [404, AccessError],
  ])('treats HTTP %i as the end of access', async (status, type) => {
    stub(status);
    await expect(fetchReviews(api, 'r1')).rejects.toBeInstanceOf(type);
    await expect(fetchReview(api, 'r1', 'v1')).rejects.toBeInstanceOf(type);
  });

  it.each([500, 503])('treats HTTP %i as temporary', async (status) => {
    stub(status);
    const error = await fetchReview(api, 'r1', 'v1').catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(RequestError);
    expect(error).not.toBeInstanceOf(AccessError);
  });

  it('keeps IDs from the page address inside their part of the path', async () => {
    const fetch = vi.fn(async (_: string) => Response.json({}));
    vi.stubGlobal('fetch', fetch);
    await fetchReview(api, '../me', 'a?b');
    await fetchReviews(api, 'r1', 'a&b');
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      `${api}/repositories/..%2Fme/reviews/a%3Fb`,
      `${api}/repositories/r1/reviews?after=a%26b`,
    ]);
  });

  it('tells a screen reader what loads behind the gray shapes', () => {
    const show = (isLoaded: boolean, error?: Error) =>
      renderToStaticMarkup(
        <LoadStatus apiUrl="http://api.test" subject="the report" isLoaded={isLoaded} error={error} skeleton={<ReportSkeleton />} />,
      );
    expect(show(false)).toMatch(/role="status" aria-busy="true" aria-label="Loading the report"/);
    expect(show(true)).toBe('');
    expect(show(false, new Error('x'))).not.toContain('aria-busy');
  });

  it('offers to sign in only to visitors who are signed out', () => {
    const render = (error: Error) =>
      renderToStaticMarkup(<LoadStatus apiUrl={api} subject="the report" isLoaded={false} error={error} />);
    expect(render(new SignedOutError(''))).toContain('Sign in with GitHub');
    expect(render(new AccessError('No access.'))).not.toContain('Sign in with GitHub');
  });
});

describe('FR-FEEDBACK-002: dismissed findings', () => {
  const dismissal = { by: 'alice', at: '2027-01-01T10:05:00.000Z', note: '<b>Checked.</b>', isCarried: false };
  const dismissed = [{ ...finding, dismissal }];

  it('keeps them visible with their result, apart from the active ones', () => {
    const html = renderReport({}, { dismissed });
    const text = textOf(html);

    expect(text).toMatch(/Confirmed defects 0 .*1 dismissed.*None left\. .*Dismissed Someone decided.*High edge case Divides by zero\./);
    expect(text).toContain('Dismissed as intended behavior By alice,');
    expect(html).toContain('&lt;b&gt;Checked.');
    expect(html).not.toContain('Restore finding');
    expect(text).not.toContain('Kept from an earlier review');
    const carried = renderReport({}, { dismissed: [{ ...finding, dismissal: { ...dismissal, isCarried: true } }] });
    expect(textOf(carried)).toContain('Kept from an earlier review');
  });

  it('does not suggest that an incomplete review is clean', () => {
    expect(textOf(renderReport({ status: 'partial' }, { dismissed }))).toContain('The rest of the change was not reviewed.');
  });

  it('offers a change only to users who can write', () => {
    const target = { apiUrl: api, repositoryId: 'r1', onChanged: () => {} };
    const show = (changes: Partial<Report>, canWrite: boolean) =>
      renderToStaticMarkup(
        <ReportView
      apiUrl={api}
      repositoryId="r1"
          review={{ ...base, repository: { owner: 'acme', name: 'shop', permission: 'write' }, report: { ...report, ...changes } }}
          target={canWrite ? target : undefined}
        />,
      );
    expect(show({ dismissed }, true)).toContain('Restore finding');
    expect(show({ defects: [finding] }, true)).toContain('Is this intended behavior?');
    expect(show({ defects: [finding] }, false)).not.toContain('Is this intended behavior?');
  });
});

describe('FR-VERIFY-004: video of what a pull request does', () => {
  const finished = {
    status: 'finished' as const,
    finishedAt: '2027-01-01T10:05:00.000Z',
    title: 'A coupon lowers the total.',
    checks: [
      { label: 'Lowers the total', expected: '45', actual: '45', isMet: true, startMs: 0 },
      { label: 'Refuses a wrong code', expected: 'an error', actual: 'nothing', isMet: false, startMs: 5_430 },
    ],
    notShown: ['Works in the mobile app'],
    script: "await click('Apply');",
    stubs: [{ specifier: 'sonner', code: 'export {}' }],
    isReused: false,
  };

  it('offers a button only to people who may press it', () => {
    expect(textOf(renderForWriter({}))).toContain('Record this change');
    expect(textOf(renderReport())).not.toContain('See the change work');
    expect(textOf(renderReport({}, { recording: finished }))).toContain('A coupon lowers the total.');
  });

  it('shows the video with its checks, and what it does not show', () => {
    const html = renderForWriter({ recording: finished });
    expect(html).toContain('src="http://api.test/repositories/r1/reviews/v1/recording/video.webm?v=2027-01-01T10%3A05%3A00.000Z"');
    for (const part of [
      '1 of 2 as expected, at commit abcdef1 .',
      'Not as expected: Refuses a wrong code Expected an error, observed nothing',
      '5.4 s',
      'Works in the mobile app Not shown in the video',
      'Record again',
      'Instead of sonner',
    ]) {
      expect(textOf(html)).toContain(part);
    }
    // Another video of the same code would show the same.
    const allMet = { ...finished, checks: finished.checks.slice(0, 1), isReused: true };
    expect(textOf(renderForWriter({ recording: allMet }))).not.toContain('Record again');
    expect(textOf(renderForWriter({ recording: allMet }))).toContain('no AI was asked');
  });

  it('explains why there is no video', () => {
    const show = (failure: 'off' | 'impossible', reason: string | null) => textOf(renderForWriter({ recording: { status: 'failed', failure, reason } }));
    expect(show('off', null)).toContain('slopslap recordings on');
    expect(show('impossible', 'Only a build.')).toContain('Its reason: Only a build.');
    expect(show('impossible', null)).toContain('Try again');
  });

  it('refreshes the page while the video is being made', () => {
    const review = (recording: Report['recording']): ReviewDetails =>
      ({ ...base, repository: { owner: 'acme', name: 'shop', permission: 'write' }, report: { ...report, recording } });
    expect([null, { status: 'waiting' as const }, { status: 'running' as const }, finished].map((one) => isChanging(review(one)))).toEqual([false, true, true, false]);
    expect(textOf(renderForWriter({ recording: { status: 'running' } }))).toContain('You can leave this page.');
  });
});
