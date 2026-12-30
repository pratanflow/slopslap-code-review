import { GitHubUnavailableError } from '@slopslap/backend';
import type { Bundle, ReviewInput } from '../context/review-input.js';
import { quote } from './describe-bundle.js';

const MAX_OFFERED_FILES = 300;

/** The files that a model may ask for, the most likely useful first. */
export function offeredFiles({ available, nearby }: Bundle): string[] {
  return [...available, ...nearby].slice(0, MAX_OFFERED_FILES);
}

export function describeOffer(paths: string[]): string {
  return `=== Files you can ask for ===\n${paths.map(quote).join('\n')}`;
}

/** Keep the first files that were offered. A model can name anything. */
export function pickOffered(paths: string[], offered: string[], limit: number): string[] {
  return [...new Set(paths)].filter((path) => offered.includes(path)).slice(0, limit);
}

/** Add the content of more files to the input. A file that GitHub does not give is left out. */
export async function readMore(input: ReviewInput, paths: string[], signal: AbortSignal): Promise<ReviewInput> {
  const sources = new Map(input.sources);
  const missing = paths.filter((path) => !sources.has(path));
  const reads = await Promise.allSettled(missing.map((path) => input.readAvailable(path)));
  for (const [i, read] of reads.entries()) {
    if (read.status === 'fulfilled') sources.set(missing[i]!, read.value);
    // The other files can still help.
    else if (!(read.reason instanceof GitHubUnavailableError)) throw read.reason;
  }
  signal.throwIfAborted();
  return { ...input, sources };
}
