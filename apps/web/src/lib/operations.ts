import type { ReviewStatus } from './reports';
import { AccessError, RequestError, send, SignedOutError } from './request';
import { fetchUser } from './session';

export type Operation =
  | 'debounce'
  | 'dispatch'
  | 'queue'
  | 'context'
  | 'candidates'
  | 'verification'
  | 'comparison'
  | 'summary'
  | 'inlineComments'
  | 'attempt';
type Stage = 'candidates' | 'verification' | 'comparison';
export type Category =
  | 'githubUnavailable'
  | 'githubRejected'
  | 'inferenceUnavailable'
  | 'unroutable'
  | 'unusable'
  | 'rejected'
  | 'interrupted'
  | 'unexpected';

export interface Outcomes {
  completed: number;
  partial: number;
  failed: number;
  cancelled: number;
}

export interface Day {
  /** Such as "2027-01-31", in UTC. */
  day: string;
  /** Null if Slopslap had no review yet. */
  reviews: Outcomes | null;
}

/** Null means that there is nothing to measure. */
interface Durations {
  count: number;
  p50Ms: number | null;
  p95Ms: number | null;
}

export interface Metrics {
  days: Day[];
  reviews: Outcomes;
  retried: number;
  /** Reviews without a trace. */
  untraced: number;
  completionRate: number | null;
  latency: Durations;
  /** From the push that led to the review. */
  wait: Durations;
  recovery: Durations & { late: number };
  steps: { operation: Operation; succeeded: number; failed: number; cancelled: number; averageMs: number | null }[];
  failures: { operation: Operation; category: Category; count: number }[];
  usage: {
    stage: Stage;
    requestedModel: string;
    model: string;
    provider: string | null;
    promptVersion: string | null;
    requests: number;
    inputTokens: number;
    outputTokens: number;
    uncounted: number;
    cost: number;
    unpriced: number;
  }[];
}

export interface PullRequestMetrics {
  id: string;
  lastReviewAt: string | null;
  reviews: Outcomes & { active: number };
  manual: number;
  recoveries: number;
  duplicates: number;
  repeatedFindings: number;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  cost: number;
  isIncomplete: boolean;
}

interface TracedReview {
  id: string;
  requestId: string | null;
  status: ReviewStatus;
  attempts: number;
  createdAt: string;
  finishedAt: string | null;
}

export interface TraceStep {
  attempt: number;
  operation: Operation;
  outcome: 'succeeded' | 'failed' | 'cancelled';
  category: Category | null;
  startedAt: string;
  finishedAt: string;
}

export interface FailedReview extends TracedReview {
  /** The step that explains its last failure. */
  failure: TraceStep;
}

export interface Trace extends TracedReview {
  steps: TraceStep[];
}

export interface Operations {
  metrics: Metrics;
  pullRequests: PullRequestMetrics[];
  failedReviews: FailedReview[];
}

/** Return null if the API does not know the address. Everyone who is not an operator gets the same answer. */
async function load<T>(url: string): Promise<T | null> {
  const response = await send(url, {});
  if (response.status === 404) return null;
  if (!response.ok) throw new RequestError('Slopslap could not load the operational data.');
  return response.json();
}

/** Offer the sign-in to users without a session. The others may not see the page. */
async function explainDenial(apiUrl: string): Promise<AccessError> {
  const user = await fetchUser(apiUrl).catch(() => undefined);
  return user === null
    ? new SignedOutError('Sign in to see this page.')
    : new AccessError('This page does not exist, or you have no access to it.');
}

export async function fetchOperations(apiUrl: string, days: number): Promise<Operations> {
  const [metrics, pullRequests, failed] = await Promise.all([
    load<Metrics>(`${apiUrl}/operations/metrics?days=${days}`),
    load<{ pullRequests: PullRequestMetrics[] }>(`${apiUrl}/operations/pull-requests?days=${days}`),
    load<{ reviews: FailedReview[] }>(`${apiUrl}/operations/reviews`),
  ]);
  if (!metrics || !pullRequests || !failed) throw await explainDenial(apiUrl);
  return { metrics, pullRequests: pullRequests.pullRequests, failedReviews: failed.reviews };
}

/** Load the review with this ID, or all reviews that the request with this ID led to. */
export async function fetchTraces(apiUrl: string, id: string): Promise<Trace[]> {
  const trace = await load<Trace>(`${apiUrl}/operations/reviews/${encodeURIComponent(id)}`);
  if (trace) return [trace];
  const found = await load<{ reviews: Trace[] }>(`${apiUrl}/operations/reviews?requestId=${encodeURIComponent(id)}`);
  if (!found) throw await explainDenial(apiUrl);
  return found.reviews;
}

export const OPERATIONS: Record<Operation, string> = {
  debounce: 'Wait for more pushes',
  dispatch: 'Send to the queue',
  queue: 'Wait for a worker',
  context: 'Read the code',
  candidates: 'Find problems',
  verification: 'Check a finding',
  comparison: 'Compare with dismissed findings',
  summary: 'Publish the summary',
  inlineComments: 'Publish inline comments',
  attempt: 'Whole attempt',
};

export const CATEGORIES: Record<Category, string> = {
  githubUnavailable: 'GitHub did not answer',
  githubRejected: 'GitHub refused the request',
  inferenceUnavailable: 'The model did not answer',
  unroutable: 'No provider meets the privacy rules',
  unusable: 'The model answered in the wrong form',
  rejected: 'OpenRouter refused the request',
  interrupted: 'The worker stopped',
  unexpected: 'Unexpected error',
};

/** Small amounts need more digits. Otherwise a cheap review looks free. */
export function describeCost(dollars: number): string {
  const digits = dollars === 0 || dollars >= 1 ? 2 : 4;
  if (dollars > 0 && dollars < 0.0001) return '< $0.0001';
  return dollars.toLocaleString('en', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

/** Like describeMs, but exact enough for steps that take less than a few seconds. */
export function describeStepMs(ms: number): string | null {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return ms < 10_000 ? `${(ms / 1000).toFixed(1)} s` : null;
}
