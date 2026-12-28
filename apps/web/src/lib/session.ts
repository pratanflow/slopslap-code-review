import type { ReviewAi } from './setup';

export interface SignedInUser {
  id: string;
  name: string;
  /** May see the operator pages. The API checks it again there. */
  isOperator: boolean;
  /** Who gets the code of the repositories. Null if only the operator knows. */
  reviewAi: ReviewAi | null;
}

// The session cookie belongs to the API's origin, so every call must include credentials.

/** Return the signed-in user, or null when there is no active session. */
export async function fetchUser(apiUrl: string): Promise<SignedInUser | null> {
  const response = await fetch(`${apiUrl}/me`, { credentials: 'include' });
  if (response.status === 401) return null;
  if (!response.ok) throw new Error(`Session check failed: HTTP ${response.status}`);
  return response.json();
}

/** Return the GitHub page where the user confirms the sign-in. */
export async function startSignIn(apiUrl: string, returnTo: string): Promise<string> {
  const response = await fetch(`${apiUrl}/api/auth/sign-in/social`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ provider: 'github', callbackURL: returnTo, errorCallbackURL: returnTo }),
  });
  if (!response.ok) throw new Error(`Sign-in failed to start: HTTP ${response.status}`);
  const { url } = await response.json();
  return url;
}

export async function signOut(apiUrl: string): Promise<void> {
  const response = await fetch(`${apiUrl}/api/auth/sign-out`, { method: 'POST', credentials: 'include' });
  if (!response.ok) throw new Error(`Sign-out failed: HTTP ${response.status}`);
}
