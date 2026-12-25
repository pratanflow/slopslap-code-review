export interface RepositoryName {
  owner: string;
  name: string;
}

export interface ConnectedRepository extends RepositoryName {
  id: string;
  permission: 'read' | 'write' | 'admin';
}

export interface RepositoryList {
  repositories: ConnectedRepository[];
  /** GitHub could not confirm access to some repositories, so the API left them out. */
  incomplete: boolean;
}

/** An error whose message can be shown to the user. */
export class RequestError extends Error {}

const SESSION_ENDED = 'Your session has ended. Reload the page and sign in again.';
const UNAVAILABLE = 'GitHub could not confirm your access. Try again later.';

export async function fetchRepositories(apiUrl: string): Promise<RepositoryList> {
  const response = await send(`${apiUrl}/repositories`, {});
  if (!response.ok) throw new RequestError('Slopslap could not load your repositories. Try again later.');
  return response.json();
}

/** List the repositories that the user could connect. Some may be connected already. */
export async function fetchAvailableRepositories(apiUrl: string): Promise<RepositoryName[]> {
  const response = await send(`${apiUrl}/repositories/available`, {});
  if (!response.ok) throw new RequestError('Slopslap could not load the repositories to choose from. Try again later.');
  return (await response.json()).repositories;
}

export async function connectRepository(apiUrl: string, owner: string, name: string): Promise<void> {
  const response = await send(`${apiUrl}/repositories`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ owner, name }),
  });
  if (response.ok) return;
  // The API names the missing GitHub App permissions.
  if (response.status === 409) throw new RequestError((await response.json()).message);
  if (response.status === 404) {
    throw new RequestError(
      `Could not connect ${owner}/${name}. Check that you are an administrator of the repository and that the Slopslap GitHub App is installed on it.`,
    );
  }
  throw new RequestError('The repository could not be connected. Try again later.');
}

export async function disconnectRepository(apiUrl: string, id: string): Promise<void> {
  const response = await send(`${apiUrl}/repositories/${id}/disconnect`, { method: 'POST' });
  // 404: it is already disconnected, or this user may no longer manage it.
  if (response.status === 404) throw new RequestError('You can no longer manage this repository.');
  if (!response.ok) throw new RequestError('The repository could not be disconnected. Try again later.');
}

// The session cookie belongs to the API's origin, so every call must include credentials.
async function send(url: string, init: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, credentials: 'include' });
  } catch {
    throw new RequestError('Slopslap could not be reached. Check your connection and try again.');
  }
  if (response.status === 401) throw new RequestError(SESSION_ENDED);
  if (response.status === 503) throw new RequestError(UNAVAILABLE);
  return response;
}
