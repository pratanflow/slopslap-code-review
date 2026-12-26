import type { RevisionFiles } from '@slopslap/backend';
import type { Change, ChangedFile, CoverageGap } from './change.js';
import { findImports, isCode, isUnsupportedCode } from './imports.js';
import { isSensitiveFile, redactSecrets } from './secrets.js';

/** Limits the requests to GitHub and the memory that one review uses. */
const MAX_FILES = 100;
const MAX_FILE_BYTES = 200_000;
const CONCURRENT_READS = 10;

/** Changed files that import each other, to be reviewed together. */
export interface Bundle {
  files: ChangedFile[];
  /** Unchanged files that they import. */
  related: string[];
}

/** Everything that a review may look at. Keep it in memory only (ADR 0015). */
export interface ReviewInput {
  baseSha: string;
  headSha: string;
  bundles: Bundle[];
  /** The content of changed and related files at the reviewed revision, by path. Without credentials. */
  sources: Map<string, string>;
  gaps: CoverageGap[];
}

/** Add the full changed files, and the files that they import, to a change. */
export async function collectInput(
  change: Change,
  revision: RevisionFiles,
  signal: AbortSignal,
): Promise<ReviewInput> {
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
    const targets = new Set<string>();
    const missing = new Set<string>();
    for (const { specifier, candidates, isLocal } of findImports(path, sources.get(path) ?? '')) {
      const target = candidates.find((candidate) => revision.sizes.has(candidate));
      if (target && target !== path) targets.add(target);
      if (!target && isLocal) missing.add(specifier);
    }
    imported.set(path, targets);
    for (const specifier of missing) gaps.push({ reason: 'missing-dependency', path, specifier });
  }

  const changed = new Set(changedPaths);
  // Styles and images say little about behavior, so read code only.
  const isRelated = (path: string) => !changed.has(path) && isCode(path);
  await read([...new Set([...imported.values()].flatMap((targets) => [...targets]))].filter(isRelated));

  const bundles = groupByImport(files, imported).map((group) => {
    const targets = new Set(group.flatMap(({ path }) => [...(imported.get(path) ?? [])]));
    return { files: group, related: [...targets].filter((path) => isRelated(path) && sources.has(path)) };
  });
  for (const path of withSecrets) gaps.push({ reason: 'secret-hidden', path });
  return { baseSha: change.baseSha, headSha: change.headSha, bundles, sources, gaps };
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
