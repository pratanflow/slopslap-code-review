import type { Dismissal, Feedback } from './ratings';
import { AccessError, RequestError, send } from './request';

export type ReviewStatus = 'queued' | 'running' | 'completed' | 'partial' | 'failed' | 'cancelled';

interface Review {
  id: string;
  /** The pull request's number. */
  pullRequest: number;
  headSha: string;
  status: ReviewStatus;
  /** The result exists, and only waits until GitHub accepts it. */
  isPublishing: boolean;
  /** It describes the pull request as it is now. */
  isCurrent: boolean;
  createdAt: string;
  finishedAt: string | null;
}

export interface ListedReview extends Review {
  /** Null if the review has no report. */
  counts: { defects: number; advisories: number; unresolved: number; dismissed: number } | null;
}

export interface ReviewHistory {
  repository: { owner: string; name: string; permission: 'read' | 'write' | 'admin' };
  reviews: ListedReview[];
  hasMore: boolean;
}

export interface CodeRange {
  path: string;
  startLine: number;
  endLine: number;
}

export interface Finding {
  id: string;
  kind: 'defect' | 'advisory';
  category: string;
  severity: 'critical' | 'high' | 'medium' | 'low' | null;
  location: CodeRange;
  claim: string;
  trigger: string | null;
  consequence: string;
  evidence: (CodeRange & { observation: string })[];
  question: string | null;
  feedback: Feedback;
  dismissal: Dismissal | null;
  recording: Recording | null;
}

/** What happened when a script used the code. The picture and the video have an address of their own. */
export interface Recording {
  isReproduced: boolean;
  checks: { label: string; expected: string; actual: string; isMet: boolean }[];
  script: string;
  stubs: { specifier: string; code: string }[];
}

/** What is needed to change findings. Only users with write access have it. */
export interface FindingTarget {
  apiUrl: string;
  repositoryId: string;
  /** Called after a change. */
  onChanged: () => void;
}

export interface Gap {
  path: string | null;
  text: string;
  specifier: string | null;
  /** The change itself was reviewed, only with less context. */
  isReviewed: boolean;
}

export interface Report {
  filesTotal: number;
  filesReviewed: number;
  gaps: Gap[];
  defects: Finding[];
  advisories: Finding[];
  unresolved: Finding[];
  /** Findings of any kind that no longer count, because they describe intended behavior. */
  dismissed: Finding[];
  /** What the change does. Null if nobody asked for a video. */
  recording: ChangeRecording | null;
}

export type ChangeRecordingFailure = 'off' | 'nothing' | 'impossible' | 'script' | 'ai' | 'unavailable';

/** A video of what a pull request does. The picture and the video have an address of their own. */
export type ChangeRecording =
  | { status: 'waiting' | 'running' }
  | { status: 'failed'; failure: ChangeRecordingFailure; reason: string | null }
  | {
      status: 'finished';
      finishedAt: string;
      title: string;
      checks: { label: string; expected: string; actual: string; isMet: boolean; startMs: number }[];
      /** What the author promises, but the video does not show. */
      notShown: string[];
      script: string;
      stubs: { specifier: string; code: string }[];
      /** The script of an earlier revision, so no AI was asked. */
      isReused: boolean;
    };

export interface ReviewDetails extends Review {
  repository: ReviewHistory['repository'];
  report: Report | null;
}

/** List the reviews of a repository, newest first. "after" is the ID of the last review of the page before. */
export async function fetchReviews(apiUrl: string, repositoryId: string, after?: string): Promise<ReviewHistory> {
  const query = after === undefined ? '' : `?after=${encodeURIComponent(after)}`;
  const response = await send(`${apiUrl}/repositories/${encodeURIComponent(repositoryId)}/reviews${query}`, {});
  if (response.status === 404) throw new AccessError('This repository does not exist, or you have no access to it.');
  if (!response.ok) throw new RequestError('Slopslap could not load the reviews.');
  return response.json();
}

export async function fetchReview(apiUrl: string, repositoryId: string, reviewId: string): Promise<ReviewDetails> {
  const path = `repositories/${encodeURIComponent(repositoryId)}/reviews/${encodeURIComponent(reviewId)}`;
  const response = await send(`${apiUrl}/${path}`, {});
  if (response.status === 404) throw new AccessError('This report does not exist, or you have no access to it.');
  if (!response.ok) throw new RequestError('Slopslap could not load the report.');
  return response.json();
}

export function linkToRecording(apiUrl: string, repositoryId: string, findingId: string) {
  const folder = `${apiUrl}/repositories/${encodeURIComponent(repositoryId)}/findings/${encodeURIComponent(findingId)}/recording`;
  return { image: `${folder}/image.png`, video: `${folder}/video.webm` };
}

/** Ask for a video of what the reviewed change does. */
export async function requestChangeRecording(apiUrl: string, repositoryId: string, reviewId: string): Promise<void> {
  const path = `repositories/${encodeURIComponent(repositoryId)}/reviews/${encodeURIComponent(reviewId)}/recording`;
  const response = await send(`${apiUrl}/${path}`, { method: 'POST' });
  if (response.status === 404) throw new RequestError('You can no longer record this pull request.');
  if (!response.ok) throw new RequestError('The recording could not be requested. Try again later.');
}

/** The time in the address makes the browser load a video that replaced another one. */
export function linkToChangeRecording(apiUrl: string, repositoryId: string, reviewId: string, finishedAt: string) {
  const folder = `${apiUrl}/repositories/${encodeURIComponent(repositoryId)}/reviews/${encodeURIComponent(reviewId)}/recording`;
  const version = encodeURIComponent(finishedAt);
  return { image: `${folder}/image.png?v=${version}`, video: `${folder}/video.webm?v=${version}` };
}

/** Whether the page of a review can change soon by itself. */
export function isChanging(review: ReviewDetails): boolean {
  const recording = review.report?.recording?.status;
  return isActive(review) || recording === 'waiting' || recording === 'running';
}

export function isActive({ status }: { status: ReviewStatus }): boolean {
  return status === 'queued' || status === 'running';
}

export function describeStatus({ status, isPublishing }: Pick<Review, 'status' | 'isPublishing'>): string {
  if (isPublishing) return 'Publishing';
  const labels = {
    queued: 'Waiting',
    running: 'Running',
    completed: 'Completed',
    partial: 'Incomplete',
    failed: 'Failed',
    cancelled: 'Cancelled',
  } satisfies Record<ReviewStatus, string>;
  return labels[status];
}

/** The time from the request to the end, including the wait for a worker. */
export function describeDuration({ createdAt, finishedAt }: Pick<Review, 'createdAt' | 'finishedAt'>): string | null {
  if (!finishedAt) return null;
  return describeMs(Date.parse(finishedAt) - Date.parse(createdAt));
}

export function describeMs(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes} min ${seconds % 60} s` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export function count(total: number, one: string, many = `${one}s`): string {
  return `${total} ${total === 1 ? one : many}`;
}

/** Link to lines of one revision on GitHub. */
export function linkToCode(
  { owner, name }: { owner: string; name: string },
  headSha: string,
  { path, startLine, endLine }: CodeRange,
): string {
  const file = path.split('/').map(encodeURIComponent).join('/');
  const lines = startLine === endLine ? `L${startLine}` : `L${startLine}-L${endLine}`;
  return `https://github.com/${owner}/${name}/blob/${headSha}/${file}#${lines}`;
}

export type HistoryFilter = 'all' | 'active' | 'defects' | 'unfinished';

export function matchesFilter(review: ListedReview, filter: HistoryFilter): boolean {
  if (filter === 'active') return isActive(review);
  if (filter === 'defects') return review.counts !== null && review.counts.defects > 0;
  if (filter === 'unfinished') return review.status === 'partial' || review.status === 'failed';
  return true;
}
