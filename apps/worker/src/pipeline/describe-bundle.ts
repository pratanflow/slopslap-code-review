import type { CoverageGap } from '@slopslap/backend';
import type { ChangedFile } from '../context/change.js';
import { readPatch } from '../context/patch.js';
import type { Bundle, ReviewInput } from '../context/review-input.js';

/** Between 45,000 and 90,000 tokens of code. Above 100,000 tokens, some models cost several times as much per token. */
const MAX_CHARACTERS = 180_000;
/** Leaves room for the code. */
const MAX_PROJECT_CHARACTERS = 30_000;
const MAX_SELECTED_CHARACTERS = 60_000;
/** Kept for files that a check asked for, because a large bundle fills the limit above alone. */
const MAX_REQUESTED_CHARACTERS = 100_000;

/** Explains the text of a bundle to a model. */
export const READING_GUIDE = `How to read the message:
- A section starts with "===". Every line of code has a prefix that ends with "|".
- In a diff, "+" marks an added line, "-" a removed line, and a space an unchanged line. The numbers count the lines of the new version. Removed lines have no number.
- "Not available" lists what is missing. "[REDACTED]" replaces a credential that was hidden on purpose. Neither is a defect.
- Files that are not shown may exist. Do not assume what they contain.`;

/** One bundle as text for a model. */
export interface BundleDescription {
  text: string;
  /** The changed files whose diff is in the text. */
  changed: Set<string>;
  /** The line numbers that the text shows, by file. A claim about any other line has no basis. */
  shown: Map<string, Set<number>>;
  /** What did not fit. */
  gaps: CoverageGap[];
}

/**
 * Describe a bundle, with the diffs first in case not everything fits. Paths are quoted and every line of code
 * starts with a prefix, so code cannot imitate the start of another section (NFR-SEC-007).
 */
export function describeBundle(
  { files, project, related }: Bundle,
  { sources, gaps: known, bundles }: ReviewInput,
  /** Files that a model chose before the review. They count toward the limit, and come before other context. */
  selected: string[] = [],
  requested: string[] = [],
): BundleDescription {
  const sections: string[] = [];
  const changed = new Set<string>();
  const shown = new Map<string, Set<number>>();
  const gaps: CoverageGap[] = [];

  const paths = new Set([...files.map(({ path }) => path), ...project, ...selected, ...related, ...requested]);
  const missing = known.filter((gap) => !('path' in gap) || paths.has(gap.path));
  if (missing.length > 0) sections.push(`=== Not available ===\n${missing.map(quote).join('\n')}`);
  let size = sections.join().length;
  let limit = MAX_CHARACTERS;

  function add(path: string, title: string, { lines, numbers }: NumberedCode): boolean {
    const section = `=== ${title} ===\n${lines.join('\n')}`;
    if (size + section.length > limit) return false;
    size += section.length;
    sections.push(section);
    shown.set(path, new Set([...(shown.get(path) ?? []), ...numbers]));
    return true;
  }

  for (const file of files) {
    if (add(file.path, describeChange(file), numberPatch(file.patch))) changed.add(file.path);
    else gaps.push({ reason: 'change-not-reviewed', path: file.path });
  }

  const addSource = (path: string, title: string) => {
    const source = sources.get(path);
    if (source === undefined) return;
    if (!add(path, `${title} ${quote(path)}`, numberSource(source))) gaps.push({ reason: 'context-limit', path });
  };
  const changedAnywhere = new Set(bundles.flatMap((bundle) => bundle.files.map(({ path }) => path)));
  const addContext = (path: string, title: string) =>
    addSource(path, changedAnywhere.has(path) ? 'Changed file, reviewed separately' : title);

  // Without a change to review, nothing needs context.
  if (changed.size === 0) return { text: sections.join('\n\n'), changed, shown, gaps };
  limit = Math.min(MAX_CHARACTERS, size + MAX_PROJECT_CHARACTERS);
  for (const path of project) addContext(path, 'Project file');
  limit = Math.min(MAX_CHARACTERS, size + MAX_SELECTED_CHARACTERS);
  for (const path of selected) addContext(path, 'Requested file');
  limit = MAX_CHARACTERS;
  for (const { path, status } of files) {
    // The diff of a new file already shows all of it.
    if (changed.has(path) && status !== 'added') addSource(path, 'Full changed file');
  }
  for (const path of related) addContext(path, 'Unchanged file');
  limit = Math.max(MAX_CHARACTERS, size + MAX_REQUESTED_CHARACTERS);
  for (const path of requested) addSource(path, 'Requested file');

  return { text: sections.join('\n\n'), changed, shown, gaps };
}

interface NumberedCode {
  lines: string[];
  numbers: number[];
}

function describeChange({ path, previousPath, status }: ChangedFile): string {
  const origin = previousPath === undefined ? '' : ` from ${quote(previousPath)}`;
  return `Diff of ${quote(path)} (${status}${origin})`;
}

export function numberSource(source: string): NumberedCode {
  const code = source.split('\n');
  if (code.at(-1) === '') code.pop();
  return { lines: code.map((line, i) => ` ${i + 1} | ${clean(line)}`), numbers: code.map((_, i) => i + 1) };
}

/** Number the lines as in the new version of the file. Removed lines have no number there. */
function numberPatch(patch: string): NumberedCode {
  const lines: string[] = [];
  const numbers: number[] = [];
  for (const { type, number, text } of readPatch(patch)) {
    if (type === 'hunk') lines.push('...');
    else if (type === 'removed') lines.push(`- | ${clean(text)}`);
    else lines.push(`${type === 'added' ? '+' : ' '}${number} | ${clean(text)}`);
    if (number !== undefined) numbers.push(number);
  }
  return { lines, numbers };
}

/** Like JSON, but also escapes the line breaks that JSON allows inside a string. */
export function quote(value: unknown): string {
  return JSON.stringify(value).replace(
    /[\u0085\u2028\u2029]/g,
    (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

/** Remove characters that a model could read as the start of a new line. */
function clean(line: string): string {
  return line.replace(/\r$/, '').replace(/[\r\v\f\u0085\u2028\u2029]/g, ' ');
}
