import { extname } from 'node:path';
import { Worker } from 'node:worker_threads';
import { readPatch } from './patch.js';
import type { ReviewInput, ToolNote } from './review-input.js';

export interface SourceFile {
  path: string;
  text: string;
}

export interface Problem {
  path: string;
  line: number;
  rule: string;
  message: string;
}

const LINTED = /\.(py|[cm]?[jt]sx?)$/;
const TIMEOUT_MS = 20 * 1000;
const MAX_MEMORY_MB = 512;
/** One mistake of a linter can repeat on every line. */
const MAX_NOTES_PER_FILE = 5;
// Tests run the source code, and Node.js reads TypeScript too.
const SCRIPT = new URL(`./lint-worker${extname(import.meta.url)}`, import.meta.url);

/**
 * Let linters read the changed files, and note what they say about added lines. They get only our own rules, and
 * never settings or plugins of the reviewed project, because those are code that somebody else wrote (NFR-SEC-007).
 * The notes only help the model, so a review goes on without them if a linter fails or takes too long.
 */
export async function lintChange(
  { bundles, sources }: Pick<ReviewInput, 'bundles' | 'sources'>,
  signal: AbortSignal,
  timeoutMs = TIMEOUT_MS,
): Promise<ToolNote[]> {
  const added = new Map<string, Set<number>>();
  const files: SourceFile[] = [];
  for (const { path, patch } of bundles.flatMap((bundle) => bundle.files)) {
    const text = sources.get(path);
    if (text === undefined || !LINTED.test(path)) continue;
    files.push({ path, text });
    added.set(path, new Set([...readPatch(patch)].flatMap(({ type, number }) => (type === 'added' ? [number!] : []))));
  }
  if (files.length === 0) return [];
  const problems = await runLinters(files, AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]));
  signal.throwIfAborted();
  const notes = Map.groupBy(
    problems.filter(({ path, line }) => added.get(path)?.has(line)),
    ({ path }) => path,
  );
  return [...notes.values()].flatMap((all) =>
    all.slice(0, MAX_NOTES_PER_FILE).map(({ path, line, rule, message }) => ({ path, line, message: `${message} (${rule})` })),
  );
}

async function runLinters(files: SourceFile[], signal: AbortSignal): Promise<Problem[]> {
  if (signal.aborted) return [];
  // An empty environment, because the linters need none of our secrets.
  const worker = new Worker(SCRIPT, {
    workerData: files,
    env: {},
    execArgv: [],
    resourceLimits: { maxOldGenerationSizeMb: MAX_MEMORY_MB },
  });
  try {
    return await new Promise((resolve) => {
      worker.once('message', resolve);
      worker.once('error', () => resolve([]));
      worker.once('exit', () => resolve([]));
      signal.addEventListener('abort', () => resolve([]), { once: true });
    });
  } finally {
    await worker.terminate();
  }
}
