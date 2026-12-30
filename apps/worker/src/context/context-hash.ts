import { createHash } from 'node:crypto';
import type { CoverageGap } from '@slopslap/backend';
import type { ChangedFile } from './change.js';
import { isCode } from './imports.js';
import type { Bundle, ReviewInput } from './review-input.js';

/** Code that the review could not see may have changed without a trace. */
const UNSEEN: CoverageGap['reason'][] = [
  'diff-too-large',
  'file-limit',
  'incomplete-file-list',
  'sensitive-file',
  'file-too-large',
  'context-limit',
];

/**
 * Identify the code that the claims about a bundle depend on. Two revisions with the same hash have the same guards,
 * callers, and requirements there, as far as Slopslap can see. Return null if it cannot tell (FR-FEEDBACK-002).
 *
 * The base revision and the diffs determine the content of every file, so no other content is needed.
 */
export function hashContext(
  bundle: Bundle,
  { baseSha, bundles, skipped, gaps }: Pick<ReviewInput, 'baseSha' | 'bundles' | 'skipped' | 'gaps'>,
): string | null {
  if (gaps.some(({ reason }) => UNSEEN.includes(reason)) || skipped.some(({ patch }) => patch === undefined)) return null;
  const files = bundles.filter((other) => isLinked(bundle, other)).flatMap((other) => other.files);
  const parts = files
    .map(({ path, previousPath, status, patch }) => JSON.stringify([path, previousPath ?? null, status, patch]))
    // A lock file decides which version of a package the code gets.
    .concat(skipped.map(({ path, patch }) => JSON.stringify([path, patch])))
    .sort();
  return createHash('sha256').update(JSON.stringify([baseSha, ...parts])).digest('hex');
}

function isLinked(bundle: Bundle, other: Bundle): boolean {
  if (other === bundle) return true;
  // Nobody knows what depends on such a file. It can state a requirement, or be code whose imports are not followed.
  if (other.files.some(({ path }) => !isCode(path))) return true;
  return uses(bundle, other.files) || uses(other, bundle.files);
}

/** Whether a bundle imports one of the files, directly or through one unchanged file, or follows its rules. */
function uses({ project, related, available }: Bundle, files: ChangedFile[]): boolean {
  return files.some(({ path }) => [project, related, available].some((paths) => paths.includes(path)));
}
