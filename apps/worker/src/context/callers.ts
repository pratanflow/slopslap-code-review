import { GitHubUnavailableError, type RevisionFiles } from '@slopslap/backend';
import { findNames } from './excerpt.js';
import { findImports, isCode } from './imports.js';
import type { Bundle } from './review-input.js';

/** Each file costs a request to GitHub, which allows only some thousand an hour. */
const MAX_SEARCHED = 60;
const MAX_SEARCHED_PER_BUNDLE = 40;
const CONCURRENT_READS = 10;
/** More of them rarely use the change in another way. */
const MAX_CALLERS = 4;
/** A module often has the name of what it defines, which does not mean that the importing file uses it. */
const MODULE_NAME = /\bfrom[ \t]+[\w.]+|(["'])[.@~][^"'\n]*\1/g;

type Files = Pick<Bundle, 'files' | 'available' | 'nearby'>;

/**
 * Find unchanged files that use what a bundle changes. The worker reads the closest files, follows their imports back
 * to the change, and looks for its names. That is certain where a guess from a file name is not. It misses callers
 * that are further away, that import the change through another file, or whose language it does not know.
 *
 * Returns the content of the callers of each bundle, those that use the most names first. Other files are forgotten.
 */
export async function findCallers(
  bundles: Files[],
  sources: Map<string, string>,
  revision: RevisionFiles,
  signal: AbortSignal,
): Promise<Map<string, string>[]> {
  const read = new Map<string, string>();
  const tried = new Set<string>();
  const found: Map<string, string>[] = [];
  for (const { files, available, nearby } of bundles) {
    // Nothing used a new file before, unless the change itself does.
    const existing = files.filter(({ path, status }) => status !== 'added' && status !== 'removed' && isCode(path));
    const { defined } = findNames(existing, sources);
    const own = new Set(existing.map(({ path }) => path));
    const close = defined.size > 0 ? [...available, ...nearby].filter(isCode).slice(0, MAX_SEARCHED_PER_BUNDLE) : [];
    const missing = close.filter((path) => !tried.has(path)).slice(0, MAX_SEARCHED - tried.size);
    for (let start = 0; start < missing.length; start += CONCURRENT_READS) {
      signal.throwIfAborted();
      const batch = missing.slice(start, start + CONCURRENT_READS);
      const results = await Promise.allSettled(batch.map((path) => revision.read(path)));
      for (const [i, result] of results.entries()) {
        tried.add(batch[i]!);
        if (result.status === 'fulfilled') read.set(batch[i]!, result.value);
        // The review works without a caller.
        else if (!(result.reason instanceof GitHubUnavailableError)) throw result.reason;
      }
    }

    const callers = close.flatMap((path) => {
      const source = read.get(path);
      if (source === undefined || !importsAny(path, source, own, revision)) return [];
      const words = new Set(source.replace(MODULE_NAME, '').match(/[\w$]+/g));
      const uses = [...defined].filter((name) => words.has(name)).length;
      return uses > 0 ? [{ path, source, uses }] : [];
    });
    callers.sort((a, b) => b.uses - a.uses);
    found.push(new Map(callers.slice(0, MAX_CALLERS).map(({ path, source }) => [path, source])));
  }
  return found;
}

function importsAny(path: string, source: string, files: Set<string>, { sizes }: RevisionFiles): boolean {
  return findImports(path, source).some(({ candidates }) => {
    const target = candidates.find((candidate) => sizes.has(candidate));
    return target !== undefined && files.has(target);
  });
}
