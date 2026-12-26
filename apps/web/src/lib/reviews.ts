import { RequestError, send } from './request';

export interface PullRequest {
  number: number;
  title: string;
}

export interface RequestedReview {
  id: string;
  headSha: string;
  status: 'queued' | 'running';
  /** False if a review of this revision was already waiting or running. */
  isNew: boolean;
  /** True if it continues an unfinished review of the same revision. */
  isRecovery: boolean;
}

const NO_ACCESS = 'You can no longer request reviews in this repository.';

/** List the open pull requests that are not drafts. */
export async function fetchPullRequests(apiUrl: string, repositoryId: string): Promise<PullRequest[]> {
  const response = await send(`${apiUrl}/repositories/${repositoryId}/pull-requests`, {});
  if (response.status === 404) throw new RequestError(NO_ACCESS);
  if (!response.ok) throw new RequestError('Slopslap could not load the pull requests. Try again later.');
  return (await response.json()).pullRequests;
}

export async function requestReview(
  apiUrl: string,
  repositoryId: string,
  number: number,
): Promise<RequestedReview> {
  const url = `${apiUrl}/repositories/${repositoryId}/pull-requests/${number}/reviews`;
  const response = await send(url, { method: 'POST' });
  if (response.status === 404) throw new RequestError(NO_ACCESS);
  // The pull request was closed or became a draft after the list was loaded.
  if (response.status === 409) throw new RequestError((await response.json()).message);
  if (!response.ok) throw new RequestError('The review could not be requested. Try again later.');
  return response.json();
}

/** Tell the user what happened to a request. */
export function describeReview(number: number, { headSha, status, isNew, isRecovery }: RequestedReview): string {
  const revision = `#${number} at commit ${headSha.slice(0, 7)}`;
  if (isNew && isRecovery) return `Retry of ${revision} requested. Finished files are not reviewed again.`;
  if (isNew) return `Review of ${revision} requested.`;
  return `A review of ${revision} is already ${status === 'running' ? 'running' : 'waiting to start'}.`;
}
