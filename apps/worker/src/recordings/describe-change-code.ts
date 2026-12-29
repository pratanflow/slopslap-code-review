import { createHash } from 'node:crypto';
import { isBuiltin } from 'node:module';
import type { ChangedFile } from '../context/change.js';
import { findImports, findPackages } from '../context/imports.js';
import { readPatch } from '../context/patch.js';
import type { ReviewInput } from '../context/review-input.js';
import { quote } from '../pipeline/describe-bundle.js';
import { RUNNABLE } from './record-defects.js';
import { isProvided } from './recording-prompt.js';

// Everything here saves tokens: a program finds what the model needs, so that one short question is enough (ADR 0026).

const MAX_BODY_CHARACTERS = 1_500;
/** About 6,000 tokens. */
const MAX_CODE_CHARACTERS = 20_000;
const MAX_OUTLINE_CHARACTERS = 4_000;
/** A longer file is shown only where it changed. */
const MAX_WHOLE_FILE_CHARACTERS = 8_000;
const MAX_FILES = 80;
const NOT_SHOWN = /(?:^|\/)(?:__tests__|__mocks__|tests?|e2e)\/|\.(?:test|spec|stories|config|d)\.[cm]?[jt]sx?$/;
const ASSET = /\.(?:css|s[ac]ss|less|svg|png|jpe?g|gif|webp|avif|ico|woff2?|json)$/;
const TYPE_IMPORT = /\b(?:import|export)\s+type\b[^;'"]*?\bfrom\s*(["'])[^"'\n]+\1/g;

export interface PullRequestText {
  title: string;
  body: string;
}

/** The changed code that a recording can show, the most visible first. */
export function findShowable({ bundles, sources }: Pick<ReviewInput, 'bundles' | 'sources'>): ChangedFile[] {
  const weigh = ({ path, patch }: ChangedFile) => countAdded(patch) * (/x$/.test(path) ? 3 : 1);
  return bundles
    .flatMap(({ files }) => files)
    .filter(({ path, patch }) => RUNNABLE.test(path) && !NOT_SHOWN.test(path) && sources.has(path) && countAdded(patch) > 0)
    .sort((a, b) => weigh(b) - weigh(a));
}

const countAdded = (patch: string) => [...readPatch(patch)].filter(({ type, text }) => type === 'added' && text.trim()).length;

/** What the code needs to run. */
export interface Runnable {
  files: Map<string, string>;
  /** Imports that lead to no file here and to no package of the recorder, with the names that are used. */
  missing: Map<string, string[]>;
}

/** Follow the imports of the changed code to the end, so that the model only has to replace what is really missing. */
export async function collectRunnable(entries: string[], input: ReviewInput, signal: AbortSignal): Promise<Runnable> {
  const readable = new Set([...input.sources.keys(), ...input.bundles.flatMap(({ available, nearby }) => [...available, ...nearby])]);
  const files = new Map<string, string>();
  const missing = new Map<string, string[]>();
  const queue = [...entries];
  for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
    if (files.has(path)) continue;
    signal.throwIfAborted();
    const source = input.sources.get(path) ?? (await input.readAvailable(path));
    files.set(path, source);
    if (!RUNNABLE.test(path)) continue;
    // The bundler leaves types out, so they need no code.
    const code = source.replace(TYPE_IMPORT, '');
    const note = (specifier: string) => missing.set(specifier, [...new Set([...(missing.get(specifier) ?? []), ...findUses(code, specifier)])]);
    for (const { specifier, candidates } of findImports(path, code).filter(({ isLocal }) => isLocal)) {
      if (ASSET.test(specifier) && !specifier.endsWith('.json')) continue;
      const target = candidates.find((candidate) => readable.has(candidate));
      if (!target || (!files.has(target) && files.size + queue.length >= MAX_FILES)) note(specifier);
      else queue.push(target);
    }
    for (const name of findPackages(code)) if (!isProvided(name) && !isBuiltin(name) && !ASSET.test(name)) note(name);
  }
  return { files, missing };
}

/** The names that a file imports, such as "{ z }". They tell what a stub must export. */
function findUses(code: string, specifier: string): string[] {
  const name = specifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return [...code.matchAll(new RegExp(`\\bimport\\s+([^;'"]{1,200}?)\\s+from\\s*["']${name}["']`, 'g'))].map((match) => match[1]!.replace(/\s+/g, ' '));
}

/** Everything that the model gets to see. */
export function describeChangeCode({ title, body }: PullRequestText, changes: ChangedFile[], { files, missing }: Runnable): string {
  const sections = [`=== What the author says ===\n${quote({ title, body: shortenBody(body) })}`];
  let left = MAX_CODE_CHARACTERS;
  const shown = new Set<string>();
  for (const change of changes) {
    const section = describeFile(change, files.get(change.path)!);
    if (section.length > left) continue;
    left -= section.length;
    shown.add(change.path);
    sections.push(section);
  }
  // For the other code, how to call it is enough.
  left = MAX_OUTLINE_CHARACTERS;
  const direct = [...shown].flatMap((path) => findImports(path, files.get(path)!).flatMap(({ candidates }) => candidates.find((one) => files.has(one)) ?? []));
  for (const path of new Set([...changes.map((change) => change.path), ...direct])) {
    const lines = shown.has(path) ? [] : outline(files.get(path)!);
    const section = `=== Exports of ${quote(path)} ===\n${lines.map((line) => `| ${line}`).join('\n')}`;
    if (lines.length === 0 || section.length > left) continue;
    left -= section.length;
    sections.push(section);
  }
  if (missing.size > 0) {
    const names = [...missing].map(([specifier, uses]) => quote({ specifier, uses }));
    sections.push(`=== Needs a stub ===\n${names.join('\n')}`);
  }
  return sections.join('\n\n');
}

/**
 * Repair what models often forget, because that is cheaper than asking again: the import of the changed code, and to
 * wait for an answer before the page is read. Neither changes what a check expects.
 */
export function completeScript(script: string, paths: string[], files: Map<string, string>): string {
  const imports = paths.flatMap((path) => {
    const names = listExports(files.get(path)!).filter((name) => {
      const isKnown = new RegExp(`\\b(?:import|const|let|var|function|class)\\b[^;=()]*\\b${name}\\b`).test(script);
      return !isKnown && new RegExp(`(?:<|(?<![.\\w'"/]))${name}\\b(?!['"])`).test(script);
    });
    return names.length > 0 ? [`import { ${names.join(', ')} } from ${JSON.stringify(`/repo/${path}`)};\n`] : [];
  });
  return imports.join('') + script.replace(/^(?:await )?(?=check\()/gm, 'await settle(); await ');
}

const listExports = (source: string) =>
  [...source.matchAll(/^export\s+(?:async\s+)?(?:function\*?|const|class|let)\s+(\w+)/gm)].map((match) => match[1]!);

/** Identifies what a script is about. A small fix keeps it, so that the same script can show the new revision. */
export function identifyChange({ title, body }: PullRequestText, changes: ChangedFile[], files: Map<string, string>): string {
  const exported = changes.map(({ path }) => [path, ...listExports(files.get(path)!)]);
  const parts = [title, shortenBody(body), exported.map((names) => names.join(' ')).sort()];
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

/** Templates, pictures, and addresses say nothing about the change. */
function shortenBody(body: string): string {
  return body
    .replace(/<!--[\s\S]*?(?:-->|$)/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\s*\n\s*/g, '\n')
    .trim()
    .slice(0, MAX_BODY_CHARACTERS);
}

/** One file with a mark before each line, so that code cannot imitate the start of a section (NFR-SEC-007). */
function describeFile({ path, status, patch }: ChangedFile, source: string): string {
  const isNew = status === 'added';
  const added = new Set([...readPatch(patch)].filter(({ type }) => type === 'added').map(({ number }) => number));
  const lines = source.split(/\r\n|[\n\r\v\f\u0085\u2028\u2029]/).map((text, index) => ({ text, isAdded: !isNew && added.has(index + 1) }));
  let shown = render(lines);
  if (shown.length > MAX_WHOLE_FILE_CHARACTERS && !isNew) {
    const near = lines.filter((_, index) => index < 1 || [-3, -2, -1, 0, 1, 2, 3].some((step) => added.has(index + 1 + step)));
    shown = `${outline(source).map((line) => `| ${line}`).join('\n')}\n| ...\n${render(near)}`;
  }
  return `=== ${isNew ? 'New file' : 'Changed file'} ${quote(path)} ===\n${shown}`;
}

function render(lines: { text: string; isAdded: boolean }[]): string {
  return lines
    .filter(({ text }) => text.trim())
    .map(({ text, isAdded }) => `${isAdded ? '+' : '|'} ${shortenLine(text)}`)
    .join('\n');
}

/** Lists of style classes and the paths of icons are long and say nothing about behavior. */
function shortenLine(line: string): string {
  return line.replace(/\b(className|d)="[^"]{24,}"/g, '$1="..."');
}

/** The lines that say what a file exports, with the fields of its types. */
function outline(source: string): string[] {
  const lines = source.split(/\r\n|[\n\r\v\f\u0085\u2028\u2029]/);
  const found: string[] = [];
  for (let index = 0; index < lines.length; index++) {
    if (!/^export\b/.test(lines[index]!)) continue;
    const isType = /^export\s+(?:declare\s+)?(?:interface|type|enum)\b/.test(lines[index]!);
    // A type ends with its closing bracket, and a signature where the code starts.
    const isEnd = (line: string) => (isType ? /^\}|^\S.*;\s*$/.test(line) : /(?:[^(]\{|=>\s*\(?|[;}\]])\s*$/.test(line));
    for (let count = 0; count < (isType ? 20 : 8) && index < lines.length; count++, index++) {
      if (lines[index]!.trim()) found.push(shortenLine(lines[index]!).slice(0, 160));
      if (isEnd(lines[index]!)) break;
    }
  }
  return found;
}
