import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AlertList } from '../src/components/alert-list.js';
import { AuditList } from '../src/components/audit-list.js';
import { OperationsView } from '../src/components/operations-view.js';
import { TraceView } from '../src/components/review-trace.js';
import {
  type Alerts,
  type AuditEvent,
  describeCost,
  fetchOperations,
  fetchTraces,
  type Metrics,
  type Operations,
  sendTestEmail,
  type Trace,
} from '../src/lib/operations.js';
import { AccessError, SignedOutError } from '../src/lib/request.js';

const nothing = { count: 0, p50Ms: null, p95Ms: null };
const usage = {
  stage: 'candidates' as const,
  requestedModel: 'lab/model',
  model: 'lab/model',
  provider: 'cloud',
  promptVersion: 'candidates-1',
  requests: 4,
  inputTokens: 12_345,
  outputTokens: 678,
  uncounted: 0,
  cost: 0.0123,
  unpriced: 0,
};
const metrics: Metrics = {
  days: [
    { day: '2027-01-30', reviews: null },
    { day: '2027-01-31', reviews: { completed: 3, partial: 0, failed: 1, cancelled: 0 } },
  ],
  reviews: { completed: 3, partial: 0, failed: 1, cancelled: 0 },
  retried: 1,
  untraced: 0,
  completionRate: 0.75,
  latency: { count: 3, p50Ms: 40_000, p95Ms: 95_000 },
  wait: nothing,
  recovery: { ...nothing, late: 0 },
  steps: [],
  failures: [],
  usage: [usage],
};
const pullRequest = {
  id: 'aaaabbbb-cccc',
  lastReviewAt: null,
  reviews: { completed: 2, partial: 0, failed: 0, cancelled: 1, active: 0 },
  manual: 1,
  recoveries: 0,
  duplicates: 0,
  repeatedFindings: 2,
  requests: 3,
  inputTokens: 300,
  outputTokens: 100,
  cost: 0,
  isIncomplete: true,
};

const alerts: Alerts = { isEmailEnabled: true, alerts: [] };
const availability = { since: '2027-01-01T00:00:00Z', available: 997, unavailable: 3, unobserved: 0, isOnTarget: true };
const rest = { alerts, availability, pullRequests: [], failedReviews: [], audit: { events: [], hasMore: false } };

/** The text that a reader sees, without markup. */
const read = (element: React.ReactElement) =>
  renderToStaticMarkup(element)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');
const PARTS = ['performance', 'failures', 'usage'] as const;
/** Every part, one after the other. */
const render = (operations: Operations) => (
  <>
    {PARTS.map((part) => (
      <OperationsView key={part} operations={operations} part={part} />
    ))}
  </>
);
const show = (changes: Partial<Metrics> = {}, more: Partial<Operations> = {}) =>
  read(render({ metrics: { ...metrics, ...changes }, ...rest, ...more }));

afterEach(() => vi.unstubAllGlobals());

describe('NFR-OBS-002: operator page', () => {
  it('shows the numbers with their basis', () => {
    const text = show({ wait: { count: 2, p50Ms: 1, p95Ms: 160_000 } });
    expect(text).toContain('Completion rate 75% Target: at least 99%. 4 reviews ended, 1 of them after a retry.');
    expect(text).toContain('Review time (P95) 1 min 35 s 3 completed reviews of any size. Median: 40 s. From the push: P95 2 min 40 s.');
    expect(text).toContain('Cost of the models $0.0123 4 requests, as charged by OpenRouter.');
    expect(text).toContain('lab/model Find problems · cloud · candidates-1 4 12,345 678 $0.0123');
  });

  it('tells a missing measurement from zero', () => {
    const text = show();
    expect(text).toContain('Sat, Jan 30 Not measured');
    expect(text).toContain('Sun, Jan 31 3 0 1 0');
    expect(text).toContain('Recovery time (P95) Not available No interrupted review continued in this period.');
    expect(show({ completionRate: null, latency: nothing })).toContain('Review time (P95) Not available No review was completed.');
    expect(show({ untraced: 2 })).toContain('2 reviews left no trace');
    expect(show()).not.toContain('left no trace');
  });

  it('does not call an unknown price free', () => {
    expect(show({ usage: [{ ...usage, cost: 0, unpriced: 4 }] })).toContain('Cost of the models Not available');
    expect(show({ usage: [{ ...usage, cost: 0, unpriced: 4 }] })).toContain('678 Unknown');
    expect(show({ usage: [{ ...usage, unpriced: 1, uncounted: 1 }] })).toContain('678 1 not counted $0.0123 1 without a price');
    expect(show({}, { pullRequests: [pullRequest] })).toContain('aaaabbbb 3 1 manual, 1 cancelled 2 0 400 $0.00 Incomplete');
  });

  it.each([
    [0, '$0.00'],
    [0.00001, '< $0.0001'],
    [0.0039, '$0.0039'],
    [12.345, '$12.35'],
  ])('shows %d dollars as %s', (cost, text) => {
    expect(describeCost(cost)).toBe(text);
  });

  it('names failures in words, with a link to the review', () => {
    const times = { startedAt: '2027-01-31T10:00:00Z', finishedAt: '2027-01-31T10:00:05Z' };
    const failure = { attempt: 1, operation: 'verification', outcome: 'failed', category: 'unroutable', ...times } as const;
    const review = { id: 'r1', requestId: null, status: 'completed', attempts: 2, createdAt: times.startedAt, finishedAt: null } as const;
    const operations = {
      metrics: { ...metrics, failures: [{ operation: 'verification', category: 'unroutable', count: 5 } as const] },
      ...rest,
      failedReviews: [{ ...review, failure }],
    };
    const text = read(render(operations));
    expect(text).toContain('Check a finding: No provider meets the privacy rules');
    expect(text).toContain('attempt 1 · completed in the end');
    expect(text).toContain('Check a finding No provider meets the privacy rules 5');
    expect(renderToStaticMarkup(render(operations))).toContain('href="/operations/reviews/r1"');
  });

  it('shows an empty state before the first review', () => {
    const text = show({ days: [{ day: '2027-01-31', reviews: null }] });
    expect(text).toContain('has not reviewed anything yet');
    expect(text).not.toContain('Completion rate');
  });
});

describe('NFR-REL-004: availability', () => {
  it('shows the share of the observed minutes, and the others apart', () => {
    const text = show();
    expect(text).toContain('Availability this month 99.7% Target: at least 99.5%. On target.');
    expect(text).toContain('Minutes available 997 Minutes unavailable 3 Minutes not checked 0');
    expect(show({}, { availability: { ...availability, isOnTarget: false } })).toContain('The target is missed.');
    expect(show({}, { availability: { ...availability, unobserved: 50, isOnTarget: null } })).toContain('Too many minutes were not checked');
  });

  it('does not call an unknown availability zero', () => {
    const unknown = { since: null, available: 0, unavailable: 0, unobserved: 0, isOnTarget: null };
    expect(show({}, { availability: unknown })).toContain('Availability this month Not available');
    expect(show({}, { availability: { ...unknown, since: '2027-01-01T00:00:00Z', unobserved: 9 } })).toContain('Not available');
  });
});

describe('NFR-OBS-004: alerts', () => {
  const alert = {
    id: 'a1',
    kind: 'blockedRoute',
    reviewId: 'r1',
    attempt: 1,
    operation: 'candidates',
    category: 'unroutable',
    occurredAt: '2027-01-31T10:00:00Z',
    emailedAt: null,
  } as const;
  const list = (value: Alerts) => <AlertList apiUrl="http://api.test" alerts={value} />;

  it('names the event, with a link to its review', () => {
    const emailed = { ...alert, id: 'a2', kind: 'lateRecovery', operation: 'attempt', emailedAt: alert.occurredAt } as const;
    const text = read(list({ isEmailEnabled: true, alerts: [alert, emailed] }));
    expect(text).toMatch(/No provider meets the privacy rules .* Find problems · attempt 1 · not emailed · r1/);
    expect(text).toMatch(/did not continue within 5 minutes .* Whole attempt · attempt 1 · emailed · r1/);
    expect(renderToStaticMarkup(list({ isEmailEnabled: true, alerts: [alert] }))).toContain('href="/operations/reviews/r1"');
  });

  it('says whether emails are on', () => {
    expect(read(list(alerts))).toMatch(/Nothing needs your attention.*Send a test email/);
    const off = read(list({ isEmailEnabled: false, alerts: [alert] }));
    expect(off).toContain('Emails are off');
    expect(off).not.toContain('not emailed');
  });

  it('explains why a test email failed', async () => {
    const reply = vi.fn(async () => Response.json({ reason: 'invalid_from_address' }, { status: 502 }));
    vi.stubGlobal('fetch', reply);
    await expect(sendTestEmail('http://api.test')).rejects.toThrow('invalid_from_address');
    expect(reply).toHaveBeenCalledWith('http://api.test/operations/alerts/test', { method: 'POST', credentials: 'include' });
  });
});

describe('NFR-SEC-008: security events', () => {
  const event: AuditEvent = {
    ...{ id: 'e1', action: 'connect', outcome: 'succeeded', occurredAt: '2027-01-31T10:00:00Z' },
    ...{ actorId: 'user-aaaa-bbbb', repositoryId: 'repo-cccc-dddd', reviewId: null, requestId: null },
  };
  const list = (events: AuditEvent[], hasMore = false) => read(<AuditList apiUrl="" first={{ events, hasMore }} />);

  it('names what happened, and the IDs that are known', () => {
    const text = list([event, { ...event, id: 'e2', action: 'signIn', outcome: 'denied', actorId: null, repositoryId: null }]);
    expect(text).toMatch(/Connected a repository .* · User user-aaa · Repository repo-ccc Sign-in failed/);
    expect(text).not.toMatch(/Request|older events/);
  });

  it('offers older events', () => {
    expect(list([event], true)).toContain('Show older events');
    const many = list(Array.from({ length: 9 }, (_, index) => ({ ...event, id: String(index) })));
    expect(many.match(/Connected a repository/g)).toHaveLength(8);
    expect(many).toContain('Show older events');
    expect(list([])).toContain('Nothing was recorded yet.');
  });
});

describe('NFR-OBS-001: trace of a review', () => {
  const step = (attempt: number, operation: string, seconds: [number, number], more = {}) => {
    const [startedAt, finishedAt] = seconds.map((second) => new Date(Date.UTC(2027, 0, 1) + second * 1000).toISOString());
    return { attempt, operation, outcome: 'succeeded', category: null, startedAt, finishedAt, ...more } as Trace['steps'][number];
  };
  const trace: Trace = {
    id: 'r1',
    requestId: 'q1',
    status: 'completed',
    attempts: 2,
    createdAt: '2027-01-01T00:01:00Z',
    finishedAt: '2027-01-01T00:02:00Z',
    steps: [
      step(0, 'debounce', [0, 60]),
      step(1, 'verification', [62, 66.25], { outcome: 'failed', category: 'inferenceUnavailable' }),
      step(2, 'attempt', [79, 81]),
      step(2, 'verification', [80, 80.4]),
    ],
  };

  it('groups the steps by attempt, and names the failed one with its reason', () => {
    const text = read(<TraceView trace={trace} />);
    expect(text).toContain('2 attempts · took 1 min 0 s');
    expect(text).toContain('Before the review Wait for more pushes : Succeeded 1 min 0 s');
    expect(text).toContain('Attempt 1 Check a finding : Failed The model did not answer 4.3 s');
    expect(text).toContain('Attempt 2 Check a finding : Succeeded 400 ms Whole attempt : Succeeded 2.0 s');
  });

  it('says why there are no steps', () => {
    expect(read(<TraceView trace={{ ...trace, steps: [] }} />)).toContain('not recorded, or have expired');
    expect(read(<TraceView trace={{ ...trace, steps: [], status: 'running' }} />)).toContain('No step has ended yet');
  });

  it('finds a review by its own ID, or by the ID of the request', async () => {
    const answers: Record<string, unknown> = { 'http://api.test/operations/reviews/r1': trace, 'http://api.test/operations/reviews?requestId=q1': { reviews: [trace] } };
    vi.stubGlobal('fetch', async (url: string) => (answers[url] ? Response.json(answers[url]) : new Response(null, { status: 404 })));
    expect(await fetchTraces('http://api.test', 'r1')).toEqual([trace]);
    expect(await fetchTraces('http://api.test', 'q1')).toEqual([trace]);
    // Both requests end this way for everyone who is not an operator.
    await expect(fetchTraces('http://api.test', 'other')).rejects.toThrow(AccessError);
    await expect(fetchOperations('http://api.test', 30)).rejects.toThrow('no access');
    vi.stubGlobal('fetch', async (url: string) => new Response(null, { status: url.endsWith('/me') ? 401 : 404 }));
    await expect(fetchOperations('http://api.test', 30)).rejects.toThrow(SignedOutError);
    await expect(fetchTraces('http://api.test', 'r1')).rejects.toThrow(SignedOutError);
  });
});
