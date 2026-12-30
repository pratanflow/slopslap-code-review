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
  | 'deduplication'
  | 'comparison'
  | 'recording'
  | 'demonstration'
  | 'summary'
  | 'inlineComments'
  | 'attempt';
type Stage = 'candidates' | 'verification' | 'deduplication' | 'comparison' | 'recording' | 'demonstration';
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

export interface Alert {
  id: string;
  /** No provider meets the privacy rules, or an interrupted review did not continue in time. */
  kind: 'blockedRoute' | 'lateRecovery';
  reviewId: string;
  attempt: number;
  operation: Operation;
  category: Category;
  occurredAt: string;
  /** Null if no email about it was sent. */
  emailedAt: string | null;
}

export interface Alerts {
  isEmailEnabled: boolean;
  /** The latest first. */
  alerts: Alert[];
}

export interface AuditEvent {
  id: string;
  action: 'signIn' | 'access' | 'operate' | 'deliver' | 'connect' | 'disconnect' | 'delete' | 'infer' | 'configure';
  outcome: 'succeeded' | 'denied';
  /** Null if nobody was signed in or Slopslap did it by itself. */
  actorId: string | null;
  repositoryId: string | null;
  reviewId: string | null;
  requestId: string | null;
  occurredAt: string;
}

/** The latest first. */
export interface AuditPage {
  events: AuditEvent[];
  hasMore: boolean;
}

/** Of the current month, in minutes. */
export interface Availability {
  /** Null if nothing was measured. */
  since: string | null;
  available: number;
  unavailable: number;
  unobserved: number;
  /** Null if it depends on the minutes that nobody checked. */
  isOnTarget: boolean | null;
}

export interface Operations {
  alerts: Alerts;
  availability: Availability;
  metrics: Metrics;
  pullRequests: PullRequestMetrics[];
  failedReviews: FailedReview[];
  audit: AuditPage;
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
  // First only one, because the API records each refused request.
  const alerts = await load<Alerts>(`${apiUrl}/operations/alerts`);
  if (!alerts) throw await explainDenial(apiUrl);
  const [availability, metrics, pullRequests, failed, audit] = await Promise.all([
    load<Availability>(`${apiUrl}/operations/availability`),
    load<Metrics>(`${apiUrl}/operations/metrics?days=${days}`),
    load<{ pullRequests: PullRequestMetrics[] }>(`${apiUrl}/operations/pull-requests?days=${days}`),
    load<{ reviews: FailedReview[] }>(`${apiUrl}/operations/reviews`),
    load<AuditPage>(`${apiUrl}/operations/audit`),
  ]);
  if (!availability || !metrics || !pullRequests || !failed || !audit) {
    throw await explainDenial(apiUrl);
  }
  return { alerts, availability, metrics, pullRequests: pullRequests.pullRequests, failedReviews: failed.reviews, audit };
}

/** Load the security events before this one. */
export async function fetchOlderEvents(apiUrl: string, after: string): Promise<AuditPage> {
  const page = await load<AuditPage>(`${apiUrl}/operations/audit?after=${encodeURIComponent(after)}`);
  if (!page) throw await explainDenial(apiUrl);
  return page;
}

/** Send an email that shows whether alerts arrive. */
export async function sendTestEmail(apiUrl: string): Promise<void> {
  const response = await send(`${apiUrl}/operations/alerts/test`, { method: 'POST' });
  if (response.ok) return;
  const { reason } = await response.json().catch(() => ({ reason: undefined }));
  throw new RequestError(reason ? `Resend did not accept the email (${reason}).` : 'The email could not be sent.');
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
  deduplication: 'Find repeated findings',
  comparison: 'Compare with dismissed findings',
  recording: 'Record a defect',
  demonstration: 'Record the change',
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
  rejected: 'The AI provider refused the request',
  interrupted: 'The worker stopped',
  unexpected: 'Unexpected error',
};

export const ALERTS: Record<Alert['kind'], string> = {
  blockedRoute: 'No provider meets the privacy rules',
  lateRecovery: 'An interrupted review did not continue within 5 minutes',
};

/** Each action, done and refused. */
export const AUDIT_ACTIONS: Record<AuditEvent['action'], [succeeded: string, denied: string]> = {
  signIn: ['Signed in', 'Sign-in failed'],
  access: ['Used a repository', 'Access refused'],
  operate: ['Opened Operations', 'Access to Operations refused'],
  deliver: ['Received a webhook', 'Webhook without a valid signature'],
  connect: ['Connected a repository', 'Connection refused'],
  disconnect: ['Disconnected a repository', 'Disconnection refused'],
  delete: ['Deleted an expired repository', 'Deletion refused'],
  configure: ['Changed the setup', 'Changing the setup without permission'],
  infer: ['Asked a model', 'No provider meets the privacy rules'],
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
