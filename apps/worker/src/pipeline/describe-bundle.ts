import type { CoverageGap } from '@slopslap/backend';
import type { ChangedFile } from '../context/change.js';
import { chooseLines, findNames } from '../context/excerpt.js';
import { isCode, isUnsupportedCode } from '../context/imports.js';
import { readPatch } from '../context/patch.js';
import type { Bundle, ReviewInput } from '../context/review-input.js';
import type { LineRange } from './line-range.js';

/** Between 45,000 and 90,000 tokens of code. Above 100,000 tokens, some models cost several times as much per token. */
const MAX_CHARACTERS = 180_000;
/** Leaves room for the code. */
const MAX_PROJECT_CHARACTERS = 30_000;
const MAX_SELECTED_CHARACTERS = 60_000;
const MAX_CALLER_CHARACTERS = 30_000;
/** Kept for files that a check asked for, because a large bundle fills the limit above alone. */
const MAX_REQUESTED_CHARACTERS = 100_000;

const MAX_NOTES = 30;

/** Explains the text of a bundle to a model. */
export const READING_GUIDE = `How to read the message:
- A section starts with "===". Every line of code has a prefix that ends with "|".
- In a diff, "+" marks an added line, "-" a removed line, and a space an unchanged line. The numbers count the lines of the new version. Removed lines have no number.
- "Not available" lists what is missing. "[REDACTED]" replaces a credential that was hidden on purpose. Neither is a defect.
- "Notes from tools" lists what programs found in the changed files, one JSON object per line. The programs saw code that you may not see, such as a lock file. A note is a hint about its line, and often not a defect.
- Files that are not shown may exist. Do not assume what they contain.`;

/** Follows the guide above wherever a message can hold excerpts. */
export const EXCERPT_GUIDE = `- An "Excerpt" shows the parts of a long file that are most likely to matter. "..." stands for lines that were left out. Leaving them out is not a defect. Do not assume what they contain.
- A "Caller" is an unchanged file that imports the changed code and uses its names. It shows which values the code gets and what others expect from it. More callers may exist.`;

/** One bundle as text for a model. */
export interface BundleDescription {
  text: string;
  /** The changed files whose diff is in the text. */
  changed: Set<string>;
  /** The line numbers that the text shows, by file. A claim about any other line has no basis. */
  shown: Map<string, Set<number>>;
  /** The files of which the text shows only an excerpt. */
  shortened: string[];
  /** What did not fit. */
  gaps: Extract<CoverageGap, { path: string }>[];
}

export interface DescriptionOptions {
  /** Files that a model chose before the review. They count toward the limit, and come before other context. */
  selected?: string[];
  /** Files that a check asked for. They are shown as a whole, unless a search found them. */
  requested?: string[];
  /** Where a search found a name. Long requested files show only these places. */
  found?: LineRange[];
  /** Lines that an excerpt must show, because claims cite them. */
  cited?: LineRange[];
  /**
   * Show long files as a whole, as far as they fit. A search needs that, because nobody knows yet which lines matter.
   */
  isWhole?: boolean;
}

/**
 * Describe a bundle, with the diffs first in case not everything fits. Paths are quoted and every line of code
 * starts with a prefix, so code cannot imitate the start of another section (NFR-SEC-007).
 */
export function describeBundle(bundle: Bundle, input: ReviewInput, options: DescriptionOptions = {}): BundleDescription {
  const describe = (whole: Whole) => describeWith(bundle, input, options, whole);
  if (!options.isWhole) return describe('none');
  const all = describe('all');
  if (all.gaps.length === 0) return all;
  // An excerpt of every file says more than some whole files without the rest. The changed files matter most.
  const changed = describe('changed');
  return changed.gaps.some(({ path }) => bundle.files.some((file) => file.path === path)) ? describe('none') : changed;
}

/** Which files are shown without a look at their length. */
type Whole = 'all' | 'changed' | 'none';

function describeWith(
  { files, project, related, callers }: Bundle,
  { sources, gaps: known, bundles, skipped, notes }: ReviewInput,
  { selected = [], requested = [], cited = [], found = [] }: DescriptionOptions,
  whole: Whole,
): BundleDescription {
  const sections: string[] = [];
  const changed = new Set<string>();
  const shown = new Map<string, Set<number>>();
  const shortened = new Set<string>();
  const gaps: BundleDescription['gaps'] = [];

  const paths = new Set([...files.map(({ path }) => path), ...project, ...selected, ...related, ...callers, ...requested]);
  const missing = known.filter((gap) => !('path' in gap) || paths.has(gap.path));
  if (missing.length > 0) sections.push(`=== Not available ===\n${missing.map(quote).join('\n')}`);
  const own = new Set(files.map(({ path }) => path));
  const hints = notes.filter(({ path }) => own.has(path)).slice(0, MAX_NOTES);
  if (hints.length > 0) sections.push(`=== Notes from tools ===\n${hints.map(quote).join('\n')}`);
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

  const names = findNames(files, sources);
  const patches = new Map(files.map(({ path, patch }) => [path, patch]));
  const addSource = (path: string, title: string, isFull: boolean) => {
    const source = sources.get(path);
    if (source === undefined) return;
    const options = {
      patch: patches.get(path),
      wanted: [...cited, ...found].filter((range) => range.path === path),
      isCode: isCode(path) || isUnsupportedCode(path),
      needsMatch: selected.includes(path),
    };
    const lines = isFull ? undefined : chooseLines(source, names, options);
    if (!add(path, `${lines ? 'Excerpt: ' : ''}${title} ${quote(path)}`, numberSource(source, lines))) {
      gaps.push({ reason: 'context-limit', path });
    } else if (lines) shortened.add(path);
  };
  const changedAnywhere = new Set(bundles.flatMap((bundle) => bundle.files.map(({ path }) => path)));
  const notReviewed = new Set(skipped.map(({ path }) => path));
  const addContext = (path: string, title: string, isFull = whole === 'all') => {
    const isChanged = changedAnywhere.has(path) ? 'Changed file, reviewed separately' : undefined;
    addSource(path, isChanged ?? (notReviewed.has(path) ? 'Generated file, changed too' : title), isFull);
  };

  // Without a change to review, nothing needs context.
  if (changed.size === 0) return { text: sections.join('\n\n'), changed, shown, shortened: [], gaps };
  limit = Math.min(MAX_CHARACTERS, size + MAX_PROJECT_CHARACTERS);
  // A rule or a package has no name that the change would mention.
  for (const path of project) addContext(path, 'Project file', true);
  limit = Math.min(MAX_CHARACTERS, size + MAX_SELECTED_CHARACTERS);
  for (const path of selected) addContext(path, 'Requested file');
  limit = Math.min(MAX_CHARACTERS, size + MAX_CALLER_CHARACTERS);
  // Most of a caller has nothing to do with the change, also for a search.
  for (const path of callers) addContext(path, 'Caller', false);
  limit = MAX_CHARACTERS;
  for (const { path, status } of files) {
    // The diff of a new file already shows all of it.
    if (changed.has(path) && status !== 'added') addSource(path, 'Changed file', whole !== 'none');
  }
  for (const path of related) addContext(path, 'Unchanged file');
  limit = Math.max(MAX_CHARACTERS, size + MAX_REQUESTED_CHARACTERS);
  for (const path of requested) addSource(path, 'Requested file', !found.some((range) => range.path === path));

  return { text: sections.join('\n\n'), changed, shown, shortened: [...shortened], gaps };
}

interface NumberedCode {
  lines: string[];
  numbers: number[];
}

function describeChange({ path, previousPath, status }: ChangedFile): string {
  const origin = previousPath === undefined ? '' : ` from ${quote(previousPath)}`;
  return `Diff of ${quote(path)} (${status}${origin})`;
}

/** Number the lines of a file. If only some of them are chosen, mark where others were left out. */
export function numberSource(source: string, chosen?: Set<number>): NumberedCode {
  const code = source.split('\n');
  if (code.at(-1) === '') code.pop();
  const lines: string[] = [];
  const numbers: number[] = [];
  let next = 1;
  for (const [i, line] of code.entries()) {
    const number = i + 1;
    if (chosen && !chosen.has(number)) continue;
    if (number !== next) lines.push('...');
    lines.push(` ${number} | ${clean(line)}`);
    numbers.push(number);
    next = number + 1;
  }
  if (next <= code.length) lines.push('...');
  return { lines, numbers };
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
