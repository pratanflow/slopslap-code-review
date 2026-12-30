import { posix } from 'node:path';
import type { CoverageGap, RevisionFiles } from '@slopslap/backend';
import { findCallers } from './callers.js';
import type { Change, ChangedFile, SkippedFile } from './change.js';
import { type FoundPlace, NameSearch } from './find-name.js';
import { isGenerated } from './generated.js';
import { findImports, isCode, isUnsupportedCode } from './imports.js';
import { compareWithLock, locateLockFile } from './lock-file.js';
import { sortByCloseness } from './nearby.js';
import { findProjectFiles } from './project-files.js';
import { isSensitiveFile, redactSecrets } from './secrets.js';

/** Limits the requests to GitHub and the memory that one review uses. */
const MAX_FILES = 100;
const MAX_FILE_BYTES = 200_000;
/** A lock file is only compared, so it never gets into a request. */
const MAX_LOCK_FILE_BYTES = 5_000_000;
const CONCURRENT_READS = 10;
/** Limits what the list of names adds to every check. */
const MAX_NEARBY = 300;
/** A model overlooks more in a large group, and its diffs leave less room for other files. */
const MAX_GROUP_FILES = 10;
const MAX_GROUP_CHARACTERS = 40_000;

/** Changed files that import each other, to be reviewed together. Many or long files are split into several bundles. */
export interface Bundle {
  files: ChangedFile[];
  /** Files that state rules or declare packages for them. */
  project: string[];
  /** Files that they import. If related changes were split, also the changed files that import them. */
  related: string[];
  /** Unchanged files that import them and use what they change, as far as the worker found them. */
  callers: string[];
  /** Files that the related files import. They are read only if a check asks for them. */
  available: string[];
  /**
   * Other code of the repository, the most likely useful first. Only the names are known here. They are read only if a
   * model asks for them.
   */
  nearby: string[];
}

/** What a program found in a changed file. It is a hint, not a claim about a defect. */
export interface ToolNote {
  path: string;
  line: number;
  message: string;
}

/** Everything that a review may look at. Keep it in memory only (ADR 0015). */
export interface ReviewInput {
  baseSha: string;
  headSha: string;
  bundles: Bundle[];
  /** The content of changed, project, and related files, and of callers, at the reviewed revision, by path. Without credentials. */
  sources: Map<string, string>;
  /** Changed files that no model sees, because a tool writes them. */
  skipped: SkippedFile[];
  notes: ToolNote[];
  gaps: CoverageGap[];
  /** Read an available file of any bundle at the reviewed revision, without credentials. */
  readAvailable(path: string): Promise<string>;
  /** Find where other code defines or uses a name. The files become available. */
  findName(name: string, bundle: Bundle, signal: AbortSignal): Promise<FoundPlace[]>;
}

/** Add the full changed files, and the files that they import, to a change. */
export async function collectInput(change: Change, revision: RevisionFiles, signal: AbortSignal): Promise<ReviewInput> {
  const gaps = [...change.gaps];
  const sources = new Map<string, string>();
  const withSecrets = new Set<string>();

  // Everything that enters the review input passes through here.
  async function redact(path: string, text: string): Promise<string> {
    const redacted = await redactSecrets(path, text);
    if (redacted !== text) withSecrets.add(path);
    return redacted;
  }

  if (!revision.isComplete) gaps.push({ reason: 'incomplete-file-list' });

  async function read(paths: string[]): Promise<void> {
    const readable: string[] = [];
    for (const path of paths) {
      const size = revision.sizes.get(path);
      if (size === undefined) continue;
      if (isSensitiveFile(path)) gaps.push({ reason: 'sensitive-file', path });
      else if (size > MAX_FILE_BYTES) gaps.push({ reason: 'file-too-large', path });
      else if (sources.size + readable.length >= MAX_FILES) gaps.push({ reason: 'context-limit', path });
      else readable.push(path);
    }
    for (let start = 0; start < readable.length; start += CONCURRENT_READS) {
      signal.throwIfAborted();
      const batch = readable.slice(start, start + CONCURRENT_READS);
      const contents = await Promise.all(batch.map((path) => revision.read(path)));
      for (const [i, path] of batch.entries()) sources.set(path, await redact(path, contents[i]!));
    }
  }

  const files: ChangedFile[] = [];
  for (const file of change.files) {
    const { path, previousPath = path } = file;
    // A renamed file still shows what the sensitive one contained.
    if (isSensitiveFile(path) || isSensitiveFile(previousPath)) gaps.push({ reason: 'sensitive-file', path });
    else files.push({ ...file, patch: await redact(path, file.patch) });
  }
  const changedPaths = files.filter(({ status }) => status !== 'removed').map(({ path }) => path);
  await read(changedPaths);

  const imported = new Map<string, Set<string>>();
  for (const path of changedPaths) {
    if (isUnsupportedCode(path)) gaps.push({ reason: 'imports-not-followed', path });
    const { targets, missing } = resolveImports(path, sources.get(path) ?? '', revision);
    imported.set(path, targets);
    for (const specifier of missing) gaps.push({ reason: 'missing-dependency', path, specifier });
  }

  const changed = new Set(changedPaths);
  const exists = (path: string) => revision.sizes.has(path);
  const projectFiles = new Map(files.map(({ path }) => [path, findProjectFiles(path, exists)]));
  await read([...new Set([...projectFiles.values()].flat())].filter((path) => !changed.has(path)));

  // Styles and images say little about behavior, so read code only.
  const isRelated = (path: string) => !changed.has(path) && isCode(path);
  await read([...new Set([...imported.values()].flatMap((targets) => [...targets]))].filter((path) => isRelated(path) && !sources.has(path)));

  const canOffer = (path: string) =>
    (isCode(path) || isUnsupportedCode(path)) && !isSensitiveFile(path) && !isGenerated(path) && revision.sizes.get(path)! <= MAX_FILE_BYTES;
  const offerable = [...revision.sizes.keys()].filter(canOffer);

  const groups = groupByImport(files, imported).flatMap((group) => splitGroup(group, imported));
  const parts = groups.map((group) => {
    const own = group.map(({ path }) => path);
    const targets = new Set(own.flatMap((path) => [...(imported.get(path) ?? [])]));
    // Linked changes come first, because a defect often lies between two changed files.
    const linked = changedPaths.filter(
      (path) => !own.includes(path) && own.some((other) => areLinked(path, other, imported)),
    );
    const related = [...linked, ...[...targets].filter(isRelated)].filter((path) => isCode(path) && sources.has(path));
    const project = [...new Set(own.flatMap((path) => projectFiles.get(path)!))].filter(
      (path) => !own.includes(path) && !related.includes(path) && sources.has(path),
    );
    const shown = new Set([...own, ...project, ...related]);
    const next = new Set(related.flatMap((path) => [...resolveImports(path, sources.get(path)!, revision).targets]));
    const available = [...next].filter((path) => !shown.has(path) && canOffer(path));
    const others = offerable.filter((path) => !shown.has(path) && !next.has(path));
    const nearby = sortByCloseness(others, own, changed).slice(0, MAX_NEARBY);
    return { files: group, project, related, available, nearby };
  });
  const found = await findCallers(parts, sources, revision, signal);
  const bundles: Bundle[] = [];
  for (const [i, part] of parts.entries()) {
    const callers = found[i]!;
    for (const [path, text] of callers) if (!sources.has(path)) sources.set(path, await redact(path, text));
    const isOther = (path: string) => !callers.has(path);
    bundles.push({ ...part, callers: [...callers.keys()], available: part.available.filter(isOther), nearby: part.nearby.filter(isOther) });
  }
  const notes = await compareLockFiles(changedPaths, sources, revision, redact);
  signal.throwIfAborted();
  const allAvailable = new Set(bundles.flatMap(({ available, nearby }) => [...available, ...nearby]));
  const search = new NameSearch(offerable, changed, async (path) => redactSecrets(path, await revision.read(path)));
  for (const path of withSecrets) gaps.push({ reason: 'secret-hidden', path });
  return {
    baseSha: change.baseSha,
    headSha: change.headSha,
    bundles,
    sources,
    skipped: change.skipped,
    notes,
    gaps,
    async readAvailable(path) {
      // The path can come from a model that read untrusted code, so allow nothing else (NFR-SEC-007).
      if (!allAvailable.has(path)) throw new Error('The file is not available to this review.');
      return sources.get(path) ?? redactSecrets(path, await revision.read(path));
    },
    async findName(name, { files }, signal) {
      const places = await search.find(name, files.map(({ path }) => path), sources, signal);
      for (const { path } of places) allAvailable.add(path);
      return places;
    },
  };
}

/** Check whether the changed package.json files match the lock files of npm. */
async function compareLockFiles(
  changed: string[],
  sources: Map<string, string>,
  revision: RevisionFiles,
  redact: (path: string, text: string) => Promise<string>,
): Promise<ToolNote[]> {
  const notes: ToolNote[] = [];
  for (const path of changed) {
    const source = sources.get(path);
    const found = posix.basename(path) === 'package.json' && source ? locateLockFile(path, (name) => revision.sizes.has(name)) : undefined;
    if (!found || revision.sizes.get(found.lock)! > MAX_LOCK_FILE_BYTES) continue;
    for (const { line, message } of compareWithLock(source!, await revision.read(found.lock), found.key)) {
      // The address of a package can contain a token.
      notes.push({ path, line, message: await redact(path, message) });
    }
  }
  return notes;
}

/** Find the files of this revision that a file imports, and the imports that lead nowhere. */
function resolveImports(path: string, source: string, { sizes }: RevisionFiles) {
  const targets = new Set<string>();
  const missing = new Set<string>();
  for (const { specifier, candidates, isLocal } of findImports(path, source)) {
    const target = candidates.find((candidate) => sizes.has(candidate));
    if (target && target !== path) targets.add(target);
    if (!target && isLocal) missing.add(specifier);
  }
  return { targets, missing };
}

function areLinked(a: string, b: string, imported: Map<string, Set<string>>): boolean {
  return Boolean(imported.get(a)?.has(b) || imported.get(b)?.has(a));
}

/** Group changed files that import each other, directly or through another changed file. */
function groupByImport(files: ChangedFile[], imported: Map<string, Set<string>>): ChangedFile[][] {
  let groups: ChangedFile[][] = [];
  for (const file of files) {
    const linked = groups.filter((group) => group.some((other) => areLinked(file.path, other.path, imported)));
    groups = [...groups.filter((group) => !linked.includes(group)), [...linked.flat(), file]];
  }
  return groups;
}

/** Split a group that is too large. Each part grows by the file with the most links to it, so close files stay together. */
function splitGroup(group: ChangedFile[], imported: Map<string, Set<string>>): ChangedFile[][] {
  const sizeOf = (files: ChangedFile[]) => files.reduce((sum, { patch }) => sum + patch.length, 0);
  const fits = (files: ChangedFile[]) => files.length <= MAX_GROUP_FILES && sizeOf(files) <= MAX_GROUP_CHARACTERS;
  if (fits(group)) return [group];

  const parts: ChangedFile[][] = [];
  let rest = group;
  while (rest.length > 0) {
    // A file that is too long alone still gets a review.
    const part = [rest[0]!];
    rest = rest.slice(1);
    const countLinks = ({ path }: ChangedFile) => part.filter((other) => areLinked(path, other.path, imported)).length;
    for (;;) {
      const candidates = rest.filter((file) => fits([...part, file]));
      if (candidates.length === 0) break;
      const next = candidates.reduce((best, file) => (countLinks(file) > countLinks(best) ? file : best));
      part.push(next);
      rest = rest.filter((file) => file !== next);
    }
    parts.push(part);
  }
  return parts;
}
