import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { type ChangeFile, checksumOf, EvaluationError, type EvaluationCase } from './dataset.js';
import type { Source } from './sources.js';

/** The result must not depend on the Git settings of the computer. */
const DIFF_SETTINGS = {
  'diff.algorithm': 'myers',
  'diff.context': '3',
  'diff.indentHeuristic': 'true',
  'diff.interHunkContext': '0',
  'diff.renameLimit': '1000',
  'diff.suppressBlankEmpty': 'false',
};
const MAX_OUTPUT_BYTES = 1024 ** 3;

const STATUS_NAMES: Record<string, string> = { A: 'added', D: 'removed', M: 'modified', R: 'renamed', T: 'changed' };

export interface Collected {
  caseId: string;
  /** "changed" means that the files differ from the recorded checksum, or that the case has none yet. */
  status: 'complete' | 'changed' | 'failed';
  checksum: string | null;
  problem: string | null;
  seconds: number;
}

/**
 * Rebuild the files of the accepted sources from their pinned commits (dataset.md, section 3). A source that cannot
 * be rebuilt does not stop the others.
 */
export async function collectCases(
  directory: string,
  clones: string,
  sources: Source[],
  cases: EvaluationCase[],
  onCase: (collected: Collected) => void,
  signal: AbortSignal,
): Promise<Collected[]> {
  const collected: Collected[] = [];
  for (const source of sources) {
    if (source.disposition !== 'accepted') continue;
    signal.throwIfAborted();
    const start = performance.now();
    const result = await collectCase(directory, clones, source, cases, signal);
    collected.push({ caseId: source.caseId, ...result, seconds: Math.round((performance.now() - start) / 100) / 10 });
    onCase(collected.at(-1)!);
  }
  return collected;
}

async function collectCase(
  directory: string,
  clones: string,
  source: Source,
  cases: EvaluationCase[],
  signal: AbortSignal,
): Promise<Pick<Collected, 'status' | 'checksum' | 'problem'>> {
  const workspace = join(directory, 'workspaces', source.caseId);
  try {
    const recorded = cases.find(({ caseId }) => caseId === source.caseId);
    if (recorded && (recorded.baseSha !== source.baseSha || recorded.headSha !== source.headSha)) {
      throw new EvaluationError('sources.jsonl and cases.jsonl name different commits.');
    }
    const git = await openClone(join(clones, `${source.repository.replace('/', '_')}.git`), source, signal);
    await exportWorkspace(git, source, workspace);
    const checksum = checksumOf(workspace);
    if (checksum === recorded?.checksum) return { status: 'complete', checksum, problem: null };
    const problem = recorded
      ? `The files changed. The recorded checksum is ${recorded.checksum}.`
      : 'cases.jsonl does not have this case yet.';
    return { status: 'changed', checksum, problem };
  } catch (error) {
    signal.throwIfAborted();
    // Nobody must take an incomplete workspace for the case.
    rmSync(workspace, { recursive: true, force: true });
    return { status: 'failed', checksum: null, problem: (error as Error).message };
  }
}

type Git = (args: string[], input?: string) => Promise<Buffer>;

/** Get the pinned commits with their history. A branch is never used instead, because it moves. */
async function openClone(
  clone: string,
  { remote, baseSha, headSha, mergeBaseSha }: Source,
  signal: AbortSignal,
): Promise<Git> {
  const git: Git = (args, input) => runGit(['--git-dir', clone, ...args], input, signal);
  if (!existsSync(clone)) await runGit(['init', '--quiet', '--bare', clone], undefined, signal);

  const isPresent = (sha: string) =>
    git(['rev-parse', '--verify', '--quiet', `${sha}^{commit}`]).then(
      () => true,
      () => false,
    );
  for (const sha of [baseSha, headSha]) {
    // The reference exists only after the whole history has arrived.
    if (await isPresent(`refs/pinned/${sha}`)) continue;
    await git(['fetch', '--quiet', '--no-tags', '--no-write-fetch-head', remote, `+${sha}:refs/pinned/${sha}`]);
  }
  const mergeBase = (await git(['merge-base', baseSha, headSha])).toString().trim();
  if (mergeBase !== mergeBaseSha) throw new EvaluationError(`The merge base is ${mergeBase}, not ${mergeBaseSha}.`);
  return git;
}

/** Write what the reviewer may see: the change, and the files of its last commit. No history, and nothing later. */
async function exportWorkspace(git: Git, { mergeBaseSha, headSha }: Source, workspace: string): Promise<void> {
  const files = await listChanges(git, mergeBaseSha, headSha);
  const blobs = await listFiles(git, headSha);
  const contents = splitBlobs(await git(['cat-file', '--batch'], blobs.map(({ id }) => `${id}\n`).join('')));

  rmSync(workspace, { recursive: true, force: true });
  mkdirSync(join(workspace, 'files'), { recursive: true });
  for (const [index, { path }] of blobs.entries()) {
    const target = join(workspace, 'files', path);
    mkdirSync(dirname(target), { recursive: true });
    // An existing file means that this computer cannot tell two names apart, such as A.ts and a.ts.
    writeFileSync(target, contents[index]!, { flag: 'wx' });
  }
  writeFileSync(join(workspace, 'change.json'), `${JSON.stringify({ files }, null, 1)}\n`);
}

/** List regular files only. Links and submodules lead out of the revision. */
async function listFiles(git: Git, sha: string): Promise<{ path: string; id: string }[]> {
  const entries = (await git(['ls-tree', '-r', '-z', sha])).toString().split('\0').filter(Boolean);
  return entries.flatMap((entry) => {
    const [, mode, id, path] = /^(\d+) \w+ (\w+)\t(.*)$/s.exec(entry)!;
    if (!mode!.startsWith('100')) return [];
    // Git itself can store names that lead out of the workspace.
    if (/[\\:]/.test(path!) || path!.split('/').some((part) => ['', '.', '..', '.git'].includes(part))) {
      throw new EvaluationError(`The file name ${JSON.stringify(path)} is not safe.`);
    }
    return [{ path: path!, id: id! }];
  });
}

/** Separate the output of `git cat-file --batch`: a line with the size, the content, and a line break for each file. */
function splitBlobs(output: Buffer): Buffer[] {
  const blobs: Buffer[] = [];
  for (let position = 0; position < output.length;) {
    const start = output.indexOf('\n', position) + 1;
    const size = Number(output.toString('utf8', position, start).trim().split(' ')[2]);
    blobs.push(output.subarray(start, start + size));
    position = start + size + 1;
  }
  return blobs;
}

/** Describe the change as GitHub lists it: one entry for each file, and its patch from the first hunk. */
async function listChanges(git: Git, from: string, to: string) {
  const diff = ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--find-renames', from, to];
  const raw = (await git([...diff.slice(0, -2), '--raw', '-z', from, to])).toString().split('\0');
  const patches = (await git(diff)).toString().split(/^(?=diff --git )/m);

  const files: ChangeFile[] = [];
  for (let index = 0; raw[index];) {
    const letter = raw[index++]!.split(' ')[4]![0]!;
    const previous = letter === 'R' ? raw[index++] : undefined;
    const filename = raw[index++]!;
    const patch: string | undefined = /^@@ .*/ms.exec(patches[files.length] ?? '')?.[0].replace(/\n$/, '');
    files.push({
      filename,
      ...(previous !== undefined && { previous_filename: previous }),
      status: STATUS_NAMES[letter] ?? 'changed',
      changes: patch?.match(/^[+-]/gm)?.length ?? 0,
      ...(patch !== undefined && { patch }),
    });
  }
  if (files.length !== patches.filter(Boolean).length) throw new Error('Git listed other files than it compared.');
  return files;
}

function runGit(args: string[], input: string | undefined, signal: AbortSignal): Promise<Buffer> {
  const settings = Object.entries(DIFF_SETTINGS).flatMap(([name, value]) => ['-c', `${name}=${value}`]);
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
  return new Promise((resolve, reject) => {
    const child = execFile(
      'git',
      [...settings, ...args],
      { encoding: 'buffer', env, maxBuffer: MAX_OUTPUT_BYTES, signal },
      (error, stdout, stderr) => {
        if (error) reject(new EvaluationError(stderr.toString().trim() || error.message));
        else resolve(stdout);
      },
    );
    // Git can stop before it has read everything. Its exit status says why.
    child.stdin!.on('error', () => {});
    child.stdin!.end(input);
  });
}
