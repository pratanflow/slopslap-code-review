/** An error whose message can be shown to the user. */
export class RequestError extends Error {}

/** The user may not see this data. Trying again does not help. */
export class AccessError extends RequestError {}

export class SignedOutError extends AccessError {}

const SESSION_ENDED = 'You are signed out. Reload the page and sign in again.';
const UNAVAILABLE = 'GitHub could not confirm your access. Try again later.';

/** Call the API. The session cookie belongs to its origin, so every call must include credentials. */
export async function send(url: string, init: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, credentials: 'include' });
  } catch {
    throw new RequestError('Slopslap could not be reached. Check your connection and try again.');
  }
  if (response.status === 401) throw new SignedOutError(SESSION_ENDED);
  if (response.status === 503) throw new RequestError(UNAVAILABLE);
  return response;
}

export function describeError(cause: unknown): string {
  return cause instanceof RequestError ? cause.message : 'Something went wrong. Try again later.';
}
