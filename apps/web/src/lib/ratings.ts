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

export const MAX_NOTE_LENGTH = 1000;

/** Save the user's rating of a finding, or withdraw it with null. Return the new feedback on the finding. */
export async function saveRating(
  apiUrl: string,
  repositoryId: string,
  findingId: string,
  rating: Rating | null,
): Promise<Feedback> {
  const path = `repositories/${encodeURIComponent(repositoryId)}/findings/${encodeURIComponent(findingId)}/rating`;
  const response = await send(
    `${apiUrl}/${path}`,
    rating
      ? { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(rating) }
      : { method: 'DELETE' },
  );
  if (response.status === 404) throw new RequestError('You can no longer rate this finding.');
  if (!response.ok) throw new RequestError('Your rating could not be saved. Try again later.');
  return response.json();
}
