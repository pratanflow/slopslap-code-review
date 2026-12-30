import type { ChangedFile } from './change.js';
import { readPatch } from './patch.js';

/** A shorter file costs little, and leaving something out could hide what matters. */
const MIN_CHARACTERS = 4_000;
/** An excerpt that saves less than this is not worth the gaps. */
const MAX_SHARE = 0.75;
/** Above this, common names match too much, and one file could push the others out of the message. */
const MAX_CHARACTERS = 30_000;
/** A longer function or class is shown only around the lines that matter. */
const MAX_BLOCK_LINES = 100;
const LINES_AROUND = 15;
/** Comments and decorators right above a block that belong to it. */
const MAX_LINES_ABOVE = 10;
/** How many places of a file show the use of one name. More of them rarely say something new. */
const MAX_USES = 3;
const MAX_TOP_LEVEL_LENGTH = 200;

const DECLARATION =
  /^\s*(?:(?:export|default|declare|public|private|protected|internal|static|abstract|final|async|pub|override|readonly)\s+)*(?:function\*?|class|def|interface|type|enum|const|let|var|func|fn|struct|trait|impl|namespace|object|fun|val)\s+(?:\([^)]*\)\s*|self\.)?([A-Za-z_$][\w$]*)/;
/** A method, such as "async pay(order) {". Words that also stand before a parenthesis are no names. */
const METHOD =
  /^\s+(?:(?:public|private|protected|static|async|override|get|set)\s+)*(?!(?:if|for|while|switch|catch|return|function|with|await|new|throw|super|do|else|typeof)\b)([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\((?!.*=>\s*\{\s*$)[^;]*\{\s*$/;
/** A function as a value, such as "save: async (order) => {" or "const save = () => {". */
const FUNCTION_VALUE =
  /^\s+(?:(?:const|let|var|readonly|static|private|public|protected)\s+)*([A-Za-z_$][\w$]*)\s*[:=]\s*(?:async\s*)?(?:function\b|\([^)]*\)[^=]*=>|[\w$]+\s*=>)/;
/** A method with a type before its name, as in Java, such as "public static Order find(long id) throws E {". */
const TYPED_METHOD =
  /^\s+(?:(?:public|private|protected|internal|static|final|abstract|synchronized|override|virtual)\s+)+(?:[\w$.<>[\],?]+\s+){1,6}([A-Za-z_$][\w$]*)\s*\([^;=]*(?:;\s*)?$/;
const LOCAL = /^\s+(?:const|let|var|val)\s/;
const PYTHON_CONSTANT = /^([A-Za-z_]\w*)\s*(?::[^=]+)?=(?!=)/;
const IMPORT = /^(?:import|from)\b|^(?:const|let|var)\b.*\brequire\(/;
const NAME = /[A-Za-z_$][\w$]{2,}/g;
const COMMENT = /^\s*(?:\/\/|\/?\*|#)/;
const BEFORE_BLOCK = /^\s*(?:@|\/\/|\/?\*|#)/;
/** What closes a bracket belongs to the block before it, such as "} else {" or ") -> int:". */
const CLOSING = /^\s*[)\]}]/;

/** Which code outside of a diff matters to the change. */
export interface ChangeNames {
  /** What the changed blocks use. Its definitions matter. */
  used: Set<string>;
  /** What the change defines, changes, or removes. The code that uses it matters. */
  defined: Set<string>;
}

/** A file whose lines can be looked up by the block that they belong to. */
class Code {
  readonly lines: string[];
  private readonly indents: (number | null)[];

  constructor(source: string) {
    this.lines = source.split('\n');
    if (this.lines.at(-1) === '') this.lines.pop();
    this.indents = this.lines.map((line) => {
      const space = /^\s*/.exec(line)![0];
      return space.length === line.length ? null : space.replaceAll('\t', '    ').length;
    });
  }

  /** The first lines of the blocks that contain a line, from the inside out, starting with the line itself. */
  headersOf(index: number): number[] {
    const headers = [index];
    let indent = this.indents[index] ?? Infinity;
    for (let i = index - 1; i >= 0 && indent > 0; i--) {
      const own = this.indents[i]!;
      if (own === null || own >= indent) continue;
      // The block starts where the bracket was opened, which is at the same indentation further up.
      if (CLOSING.test(this.lines[i]!)) indent = own + 1;
      else {
        headers.push(i);
        indent = own;
      }
    }
    return headers;
  }

  /** The last line of the block that starts here. */
  endOf(start: number): number {
    const indent = this.indents[start];
    let end = start;
    if (indent === null || indent === undefined) return end;
    for (let i = start + 1; i < this.lines.length; i++) {
      const own = this.indents[i]!;
      if (own === null) continue;
      if (own < indent || (own === indent && !CLOSING.test(this.lines[i]!))) break;
      end = i;
    }
    return end;
  }

  /** Like nameAt, but not for a local variable, whose name says nothing to other code. */
  publicNameAt(index: number): string | undefined {
    const line = this.lines[index]!;
    const isLocal = this.indents[index] !== 0 && LOCAL.test(line) && !FUNCTION_VALUE.test(line);
    return isLocal ? undefined : this.nameAt(index);
  }

  /** The name that a line defines. */
  private nameAt(index: number): string | undefined {
    const line = this.lines[index]!;
    return (DECLARATION.exec(line) ?? METHOD.exec(line) ?? TYPED_METHOD.exec(line) ?? FUNCTION_VALUE.exec(line) ?? PYTHON_CONSTANT.exec(line))?.[1];
  }

  /** Whether a statement stands outside of all blocks, such as a setting. A long line is rather data. */
  isTopLevel(index: number): boolean {
    const line = this.lines[index]!;
    if (this.indents[index] !== 0 || line.length > MAX_TOP_LEVEL_LENGTH) return false;
    return !CLOSING.test(line) && !COMMENT.test(line);
  }

  namesIn(start: number, end: number): Set<string> {
    return new Set(this.lines.slice(start, end + 1).flatMap((line) => line.match(NAME) ?? []));
  }
}

/** The lines of a file that an excerpt shows. Lines count from 0 here. */
class Selection {
  readonly shown = new Set<number>();

  constructor(readonly code: Code) {}

  /** Show the largest block around a line that is not too long, and the first line of each block around that. */
  add(index: number): [start: number, end: number] {
    const headers = this.code.headersOf(index);
    const fitting = headers.filter((header) => this.code.endOf(header) - header < MAX_BLOCK_LINES);
    const header = fitting.at(-1)!;
    let [start, end] = [header, this.code.endOf(header)];
    // Only single lines fit, so the function around them is too long.
    if (header === index || end - start < 2 * LINES_AROUND) {
      const outer = headers[headers.indexOf(header) + 1];
      if (outer !== undefined) {
        start = Math.max(outer, Math.min(start, index - LINES_AROUND));
        end = Math.min(this.code.endOf(outer), Math.max(end, index + LINES_AROUND));
      }
    }
    for (let i = start; i <= end; i++) this.shown.add(i);
    for (const outer of headers) this.shown.add(outer);
    for (let i = start - 1; i >= start - MAX_LINES_ABOVE && BEFORE_BLOCK.test(this.code.lines[i] ?? ''); i--) {
      this.shown.add(i);
    }
    return [start, end];
  }
}

/** Find the names that connect the changed files of a bundle with other code. */
export function findNames(files: ChangedFile[], sources: Map<string, string>): ChangeNames {
  const used = new Set<string>();
  const defined = new Set<string>();
  for (const { path, patch, status } of files) {
    const removed = [...readPatch(patch)].filter(({ type }) => type === 'removed').map(({ text }) => text);
    const old = new Code(removed.join('\n'));
    for (const index of old.lines.keys()) addTo(defined, old.publicNameAt(index));
    const source = sources.get(path);
    if (source === undefined || status === 'removed') continue;
    const code = new Code(source);
    const selection = new Selection(code);
    for (const index of changedLines(patch)) {
      if (index >= code.lines.length) continue;
      const [start, end] = selection.add(index);
      for (const name of code.namesIn(start, end)) used.add(name);
      for (const header of code.headersOf(index)) addTo(defined, code.publicNameAt(header));
    }
  }
  return { used, defined };
}

/** The numbers of the lines that define or use a name. Definitions come first. */
export function findPlaces(source: string, name: string): { isDefined: boolean; lines: number[] } {
  const code = new Code(source);
  const lines = [...code.lines.entries()].filter(([, line]) => line.match(NAME)?.some((word) => word === name));
  const defines = ([index]: [number, string]) => code.publicNameAt(index) === name;
  // An import says nothing about how the name is used.
  const uses = lines.filter((one) => !defines(one) && !IMPORT.test(one[1]) && !COMMENT.test(one[1]));
  const definitions = lines.filter(defines);
  return { isDefined: definitions.length > 0, lines: [...definitions, ...uses].map(([index]) => index + 1) };
}

function addTo(names: Set<string>, name: string | undefined): void {
  // Short names and special methods, such as "i" and "__init__", would match everywhere.
  if (name !== undefined && name.length > 2 && !name.startsWith('__')) names.add(name);
}

/** The added lines, and the line before each removed one, or the line after it at the start of a hunk. */
function changedLines(patch: string): Set<number> {
  const changed = new Set<number>();
  let removedAt = 0;
  for (const { type, number, text } of readPatch(patch)) {
    if (type === 'hunk') removedAt = Math.max(0, Number(/\+(\d+)/.exec(text)![1]) - 1);
    if (type === 'added') changed.add(number! - 1);
    if (type === 'removed') changed.add(removedAt);
    if (number !== undefined) removedAt = number - 1;
  }
  return changed;
}

/**
 * Choose the lines of a file that matter to a change: the blocks around the changed lines and the lines asked for,
 * definitions that the change uses, and code that uses what it defines. Also show every import, and the first line of
 * every other definition, so that a reader knows what is left out. Works by indentation and names, so it is the same for all
 * languages, and it can miss something. A very long excerpt leaves out the lines that were found by name. Returns the line numbers, or undefined if the whole file should be shown.
 */
export function chooseLines(
  source: string,
  names: ChangeNames,
  {
    patch = '',
    wanted = [],
    isCode = true,
    needsMatch = false,
  }: {
    patch?: string;
    /** Ranges of line numbers that must be shown. */
    wanted?: { startLine: number; endLine: number }[];
    isCode?: boolean;
    /** Show the whole file if none of the names occurs in it, because someone chose it for another reason. */
    needsMatch?: boolean;
  } = {},
): Set<number> | undefined {
  if (source.length < MIN_CHARACTERS) return undefined;
  const code = new Code(source);
  const selection = new Selection(code);
  const important = [...changedLines(patch), ...wanted.flatMap(({ startLine, endLine }) => [startLine - 1, endLine - 1])];
  for (const index of important) if (index >= 0 && index < code.lines.length) selection.add(index);
  for (const { startLine, endLine } of wanted) {
    for (let i = startLine - 1; i < Math.min(endLine, code.lines.length); i++) selection.shown.add(i);
  }
  /** What remains if the names match too much. */
  const required = new Set(selection.shown);
  let hasMatch = important.length > 0;
  const uses = new Map<string, number>();
  for (const [index, line] of code.lines.entries()) {
    const name = code.publicNameAt(index);
    if (IMPORT.test(line)) {
      const [start, end] = selection.add(index);
      for (let i = start; i <= end; i++) required.add(i);
    } else if (name !== undefined && code.endOf(index) > index) required.add(index);
    if (name !== undefined && names.used.has(name)) {
      selection.add(index);
      hasMatch = true;
    } else if (name !== undefined ? code.endOf(index) > index : isCode && code.isTopLevel(index)) {
      selection.shown.add(index);
    }
    if (selection.shown.has(index)) continue;
    const mentioned = (line.match(NAME) ?? []).filter((word) => names.defined.has(word) && (uses.get(word) ?? 0) < MAX_USES);
    if (mentioned.length === 0) continue;
    selection.add(index);
    hasMatch = true;
    for (const word of mentioned) uses.set(word, (uses.get(word) ?? 0) + 1);
  }
  if (selection.shown.size === 0 || (needsMatch && !hasMatch)) return undefined;
  const lengthOf = (lines: Set<number>) => [...lines].reduce((sum, index) => sum + code.lines[index]!.length + 1, 0);
  const length = lengthOf(selection.shown);
  const chosen = Math.min(length, source.length) > MAX_CHARACTERS ? required : selection.shown;
  if (chosen.size === 0 || lengthOf(chosen) > source.length * MAX_SHARE) return undefined;
  return new Set([...chosen].sort((a, b) => a - b).map((index) => index + 1));
}
