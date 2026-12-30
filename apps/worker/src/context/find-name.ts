import { GitHubUnavailableError } from '@slopslap/backend';
import { findPlaces } from './excerpt.js';
import { sortByCloseness } from './nearby.js';

/** Each file costs a request to GitHub, which allows only some thousand an hour. */
const MAX_READ = 60;
const MAX_READ_PER_NAME = 20;
const CONCURRENT_READS = 10;
/** The place that defines a name and those that use it closest usually answer a question about it. */
const MAX_FILES = 3;
const MAX_PLACES_PER_FILE = 3;

/** Where a file defines or uses a name. */
export interface FoundPlace {
  path: string;
  startLine: number;
  endLine: number;
}

/**
 * Find the files of a revision that define or use a name. GitHub cannot search a revision, so this reads files whose
 * name fits, and then the closest ones. It can miss a file that is far away.
 */
export class NameSearch {
  private readonly tried = new Set<string>();
  private readonly texts = new Map<string, string>();
  private last: Promise<unknown> = Promise.resolve();

  constructor(
    /** Only code that may be shown to a model. */
    private readonly paths: string[],
    private readonly changed: Set<string>,
    /** Returns the content without credentials. */
    private readonly read: (path: string) => Promise<string>,
  ) {}

  /** Returns the files that define the name first. Files in "known" are searched without another request. */
  find(asked: string, near: string[], known: Map<string, string>, signal: AbortSignal): Promise<FoundPlace[]> {
    // One after the other, so that a search never misses a file that another one is still reading.
    const result = this.last.then(() => this.findNext(asked, near, known, signal));
    this.last = result.catch(() => {});
    return result;
  }

  private async findNext(asked: string, near: string[], known: Map<string, string>, signal: AbortSignal): Promise<FoundPlace[]> {
    // "Order.pay()" and "Order#pay" ask for "pay", which probably is in a file called "order".
    const parts = asked.match(/[A-Za-z_$][\w$]*/g) ?? [];
    const name = parts.at(-1);
    // A sentence is no name, and a short name would match everywhere.
    if (name === undefined || name.length < 3 || /\s/.test(asked.trim())) return [];

    const wanted = new Set(parts.map(simplify));
    const isNamedSo = (path: string) => wanted.has(simplify(path.replace(/^.*\//, '').replace(/\..*$/, '')));
    const modules = findModules(parts, known.values());
    const isImported = (path: string) => modules.some((module) => `/${path}`.replace(/\.\w+$/, '/').includes(module));
    const closest = sortByCloseness(this.paths, near, this.changed);
    const next = [...new Set([...closest.filter(isImported), ...closest.filter(isNamedSo), ...closest])].filter((path) => !known.has(path));
    for (let left = MAX_READ_PER_NAME; ; ) {
      const found = this.searchTexts(name, known, closest);
      const isSettled = found[0]?.isDefined && found.length > 1;
      const batch = next.filter((path) => !this.tried.has(path)).slice(0, Math.min(CONCURRENT_READS, left, MAX_READ - this.tried.size));
      if (isSettled || batch.length === 0) {
        return found
          .slice(0, MAX_FILES)
          .flatMap(({ path, lines }) => lines.slice(0, MAX_PLACES_PER_FILE).map((line) => ({ path, startLine: line, endLine: line })));
      }
      left -= batch.length;
      await this.readAll(batch, signal);
    }
  }

  private searchTexts(name: string, known: Map<string, string>, closest: string[]) {
    const allowed = new Set(this.paths);
    const found = [...new Map([...this.texts, ...known])].flatMap(([path, text]) => {
      if (!allowed.has(path) || !text.includes(name)) return [];
      const places = findPlaces(text, name);
      return places.lines.length > 0 ? [{ path, ...places }] : [];
    });
    const rank = new Map(closest.map((path, i) => [path, i]));
    found.sort((a, b) => Number(b.isDefined) - Number(a.isDefined) || rank.get(a.path)! - rank.get(b.path)!);
    return found;
  }

  private async readAll(paths: string[], signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    for (const path of paths) this.tried.add(path);
    const results = await Promise.allSettled(paths.map((path) => this.read(path)));
    for (const [i, result] of results.entries()) {
      if (result.status === 'fulfilled') this.texts.set(paths[i]!, result.value);
      // The other files can still help.
      else if (!(result.reason instanceof GitHubUnavailableError)) throw result.reason;
    }
  }
}

const JAVASCRIPT_IMPORT = /\bimport\b([^;'"]{0,2000}?)\bfrom\s*["']([^"'\n]+)["']/g;
const PYTHON_IMPORT = /^[ \t]*from[ \t]+([\w.]+)[ \t]+import[ \t]+(\([^)]*\)|[^\n]+)/gm;

/** Which folders and files the known code imports a name from, such as "/lib/queries/" for "@shop/lib/queries". */
function findModules(names: string[], sources: Iterable<string>): string[] {
  const modules = new Set<string>();
  const add = (imported: string, steps: string[]) => {
    if (!names.some((name) => imported.match(/[\w$]+/g)?.includes(name))) return;
    const folders = steps.filter((step) => !/^[.@~]*$/.test(step) && !step.startsWith('@'));
    if (folders.length > 0) modules.add(`/${folders.join('/').replace(/\.[cm]?[jt]sx?$/, '')}/`);
  };
  for (const source of sources) {
    for (const [, imported, module] of source.matchAll(JAVASCRIPT_IMPORT)) add(imported!, module!.split('/'));
    for (const [, module, imported] of source.matchAll(PYTHON_IMPORT)) add(imported!, module!.split('.'));
  }
  return [...modules];
}

/** "OptimizedImage" is in "optimized_image.rb". */
const simplify = (name: string) => name.replace(/[^A-Za-z0-9]/g, '').toLowerCase();
