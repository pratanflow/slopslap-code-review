import { RequestError, send } from './request';

export type Verdict = 'correct' | 'incorrect' | 'unsure';
export type Flag = 'duplicate' | 'wrongSeverity' | 'unnecessary';

export interface Rating {
  /** Null if the user only set flags. */
  verdict: Verdict | null;
  flags: Flag[];
  note: string | null;
}

export interface Feedback {
  /** How many users chose each answer. */
  correct: number;
  incorrect: number;
  unsure: number;
  /** The rating of the signed-in user. */
  own: Rating | null;
}

/** Says that a finding describes intended behavior, so it no longer counts. */
export interface Dismissal {
  /** Null if the account no longer exists. */
  by: string | null;
  at: string;
  note: string | null;
  /** The dismissal is from another review of the pull request. */
  isCarried: boolean;
}

export const MAX_NOTE_LENGTH = 1000;

/** Save the user's rating of a finding, or withdraw it with null. Return the new feedback on the finding. */
export async function saveRating(
  apiUrl: string,
  repositoryId: string,
  findingId: string,
  rating: Rating | null,
): Promise<Feedback> {
  const response = await change(apiUrl, repositoryId, findingId, 'rating', rating);
  if (response.status === 404) throw new RequestError('You can no longer rate this finding.');
  if (!response.ok) throw new RequestError('Your rating could not be saved. Try again later.');
  return response.json();
}

/** Dismiss a finding for everyone, or restore it with null. */
export async function saveDismissal(
  apiUrl: string,
  repositoryId: string,
  findingId: string,
  dismissal: Pick<Dismissal, 'note'> | null,
): Promise<void> {
  const response = await change(apiUrl, repositoryId, findingId, 'dismissal', dismissal);
  if (response.status === 404) throw new RequestError('You can no longer change this finding.');
  if (!response.ok) throw new RequestError('The finding could not be changed. Try again later.');
}

/** Replace what is saved about a finding, or delete it with null. */
function change(apiUrl: string, repositoryId: string, findingId: string, name: string, value: object | null) {
  const path = `repositories/${encodeURIComponent(repositoryId)}/findings/${encodeURIComponent(findingId)}/${name}`;
  return send(
    `${apiUrl}/${path}`,
    value
      ? { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(value) }
      : { method: 'DELETE' },
  );
}
