import type { CoverageGap, RevisionFiles } from '@slopslap/backend';
import type { Change, ChangedFile } from './change.js';
import { findImports, isCode, isUnsupportedCode } from './imports.js';
import { sortByCloseness } from './nearby.js';
import { findProjectFiles } from './project-files.js';
import { isSensitiveFile, redactSecrets } from './secrets.js';

/** Limits the requests to GitHub and the memory that one review uses. */
const MAX_FILES = 100;
const MAX_FILE_BYTES = 200_000;
const CONCURRENT_READS = 10;
/** Limits what the list of names adds to every check. */
const MAX_NEARBY = 300;

/** Changed files that import each other, to be reviewed together. */
export interface Bundle {
  files: ChangedFile[];
  /** Files that state rules or declare packages for them. */
  project: string[];
  /** Unchanged files that they import. */
  related: string[];
  /** Files that the related files import. They are read only if a check asks for them. */
  available: string[];
  /**
   * Other code of the repository, the most likely useful first. A caller, a test, or the other side of an interface is
   * not imported by the change, so only the names are known here. They are read only if a check asks for them.
   */
  nearby: string[];
}

/** Everything that a review may look at. Keep it in memory only (ADR 0015). */
export interface ReviewInput {
  baseSha: string;
  headSha: string;
  bundles: Bundle[];
  /** The content of changed, project, and related files at the reviewed revision, by path. Without credentials. */
  sources: Map<string, string>;
  gaps: CoverageGap[];
  /** Read an available file of any bundle at the reviewed revision, without credentials. */
  readAvailable(path: string): Promise<string>;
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
    isCode(path) && !isSensitiveFile(path) && revision.sizes.get(path)! <= MAX_FILE_BYTES;
  const offerable = [...revision.sizes.keys()].filter(canOffer);

  const bundles = groupByImport(files, imported).map((group) => {
    const targets = new Set(group.flatMap(({ path }) => [...(imported.get(path) ?? [])]));
    const related = [...targets].filter((path) => isRelated(path) && sources.has(path));
    const own = group.map(({ path }) => path);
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
  const allAvailable = new Set(bundles.flatMap(({ available, nearby }) => [...available, ...nearby]));
  for (const path of withSecrets) gaps.push({ reason: 'secret-hidden', path });
  return {
    baseSha: change.baseSha,
    headSha: change.headSha,
    bundles,
    sources,
    gaps,
    async readAvailable(path) {
      // The path can come from a model that read untrusted code, so allow nothing else (NFR-SEC-007).
      if (!allAvailable.has(path)) throw new Error('The file is not available to this review.');
      return sources.get(path) ?? redactSecrets(path, await revision.read(path));
    },
  };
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

/** Group changed files that import each other, directly or through another changed file. */
function groupByImport(files: ChangedFile[], imported: Map<string, Set<string>>): ChangedFile[][] {
  let groups: ChangedFile[][] = [];
  for (const file of files) {
    const isLinked = (other: ChangedFile) =>
      imported.get(file.path)?.has(other.path) || imported.get(other.path)?.has(file.path);
    const linked = groups.filter((group) => group.some(isLinked));
    groups = [...groups.filter((group) => !linked.includes(group)), [...linked.flat(), file]];
  }
  return groups;
}
