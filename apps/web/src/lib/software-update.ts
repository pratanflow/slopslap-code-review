import { AccessError, RequestError, send } from './request';

export type UpdateStep = 'download' | 'build' | 'backup' | 'migrate' | 'start' | 'terminal' | 'interrupted';

export interface SoftwareUpdate {
  /** Null if Slopslap cannot be updated from the dashboard. */
  version: string | null;
  /** Null if this is the newest version. */
  release: { tag: string; name: string; notes: string } | null;
  progress: { status: 'running' | 'finished' | 'failed'; step: UpdateStep | null } | null;
}

/** In the order in which they happen. */
export const STEPS: { step: UpdateStep; label: string }[] = [
  { step: 'download', label: 'Download' },
  { step: 'build', label: 'Build' },
  { step: 'backup', label: 'Back up' },
  { step: 'migrate', label: 'Prepare the database' },
  { step: 'start', label: 'Restart' },
];

const FAILURES: Record<UpdateStep, string> = {
  download: 'The new version could not be downloaded.',
  build: 'The new version could not be built.',
  backup: 'The backup failed, so nothing was updated.',
  migrate: 'The database could not be prepared for the new version.',
  start: 'The new version did not start.',
  terminal: 'This update needs your password once.',
  interrupted: 'The update stopped before it was finished.',
};

export function describeUpdateFailure(step: UpdateStep | null): string {
  return step ? FAILURES[step] : 'The update failed.';
}

export interface UpdateNews {
  kind: 'available' | 'running' | 'finished' | 'failed';
  /** Other news has another ID, so closing one does not hide the next. */
  id: string;
}

/** What the operator should know now. `hasSeenUpdate` means that this page is still the one of the previous version. */
export function findUpdateNews({ release, progress }: SoftwareUpdate, hasSeenUpdate: boolean): UpdateNews | null {
  if (progress?.status === 'running') return { kind: 'running', id: 'running' };
  if (progress?.status === 'finished' && hasSeenUpdate) return { kind: 'finished', id: 'finished' };
  if (!release) return null;
  return progress?.status === 'failed'
    ? { kind: 'failed', id: `failed:${release.tag}:${progress.step}` }
    : { kind: 'available', id: `available:${release.tag}` };
}

const CLOSED_KEY = 'closed-update-news';

/** Without storage, the notice only comes back on the next visit. */
export function readClosedNews(): string | null {
  try {
    return localStorage.getItem(CLOSED_KEY);
  } catch {
    return null;
  }
}

export function saveClosedNews(id: string | null): void {
  try {
    if (id) localStorage.setItem(CLOSED_KEY, id);
    else localStorage.removeItem(CLOSED_KEY);
  } catch {
    // The page still remembers it.
  }
}

export async function fetchSoftwareUpdate(apiUrl: string): Promise<SoftwareUpdate> {
  const response = await send(`${apiUrl}/operations/update`, {});
  if (response.status === 404) throw new AccessError('Only the operator can update Slopslap.');
  if (!response.ok) throw new RequestError('Slopslap could not look for updates.');
  return response.json();
}

export async function startUpdate(apiUrl: string): Promise<void> {
  const response = await send(`${apiUrl}/operations/update`, { method: 'POST' });
  if (response.status === 409) throw new RequestError('An update is running already, or there is nothing to update.');
  if (!response.ok) throw new RequestError('The update could not be started. Try again.');
}
