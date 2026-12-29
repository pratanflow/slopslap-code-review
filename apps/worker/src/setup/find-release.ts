import { z } from 'zod';

const REPOSITORY = 'https://api.github.com/repos/pratanflow/slopslap-code-review';
const TIMEOUT_MS = 20 * 1000;
const MAX_NOTES = 10_000;

const Release = z.object({ tag_name: z.string(), name: z.string().nullish(), body: z.string().nullish() });
const Comparison = z.object({ status: z.enum(['ahead', 'behind', 'identical', 'diverged']) });

export interface Release {
  tag: string;
  name: string;
  notes: string;
}

/** Find the newest release of Slopslap. Null if there is none, or if this version has everything that it has. */
export async function findRelease(version: string, stopped: AbortSignal): Promise<Release | null> {
  const signal = AbortSignal.any([stopped, AbortSignal.timeout(TIMEOUT_MS)]);
  const latest = await ask('/releases/latest', signal);
  if (!latest) return null;
  const { tag_name: tag, name, body } = Release.parse(latest);
  // An installation can be newer than the last release. An older version could not use its database.
  const comparison = await ask(`/compare/${version}...${encodeURIComponent(tag)}?per_page=1`, signal);
  if (!comparison || Comparison.parse(comparison).status !== 'ahead') return null;
  return { tag, name: name || tag, notes: (body ?? '').slice(0, MAX_NOTES) };
}

async function ask(path: string, signal: AbortSignal): Promise<unknown> {
  const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'slopslap' };
  const response = await fetch(REPOSITORY + path, { headers, signal });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`GitHub answered with ${response.status}.`);
  return response.json();
}
