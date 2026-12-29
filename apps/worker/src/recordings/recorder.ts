import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import type { RecordingScript } from './recording-prompt.js';

const run = promisify(execFile);

/** The recorder ends by itself before that. */
const TIMEOUT_MS = 60_000;
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_VIDEO_BYTES = 8 * 1024 * 1024;
const MAX_OUTPUT_BYTES = 16 * 1024 * 1024;
/** Each one needs up to a gigabyte of memory. */
const MAX_CONTAINERS = 2;

/** Bytes in Base64 that start like a file of this type. */
const file = (start: string, limit: number) =>
  z
    .string()
    .transform((text) => new Uint8Array(Buffer.from(text, 'base64')))
    .refine((bytes) => bytes.length <= limit && Buffer.from(bytes).toString('latin1').startsWith(start));
const check = z.object({
  label: z.string().max(300),
  expected: z.string().max(300),
  actual: z.string().max(300),
  isMet: z.boolean(),
  startMs: z.number().int().min(0),
});
/** Code under review ran in the container, so nothing in its output can be trusted. */
const output = z.union([
  z.object({
    checks: z.array(check).min(1).max(20),
    used: z.array(z.string()),
    image: file('\x89PNG', MAX_IMAGE_BYTES),
    video: file('\x1a\x45\xdf\xa3', MAX_VIDEO_BYTES),
  }),
  z.object({ error: z.string().max(2000) }),
]);
export type Recorded = Exclude<z.infer<typeof output>, { error: string }>;

/** The sandbox itself does not work, for example because Docker does not answer. */
export class RecorderError extends Error {}

/** Runs a script with code under review in a container that has no network, no secrets, and no files of the machine. */
export class Recorder {
  constructor(private readonly image: string) {}

  /** Returns the recording, or why the script does not work. */
  async record(
    scenario: RecordingScript & { title: string },
    /** The code under review, by path. The recorder can also use a folder with a whole repository. */
    files: Map<string, string>,
    signal: AbortSignal,
  ): Promise<Recorded | { error: string }> {
    const release = await reserveContainer();
    let directory: string | undefined;
    const name = `slopslap-recording-${randomUUID()}`;
    try {
      signal.throwIfAborted();
      // Only this user can enter the folder, but the user of the container must be able to read what is in it.
      directory = await mkdtemp(join(tmpdir(), 'slopslap-recording-'));
      const job = join(directory, 'job');
      await mkdir(join(job, 'repo'), { recursive: true, mode: 0o755 });
      await writeFile(join(job, 'scenario.json'), JSON.stringify(scenario), { mode: 0o644 });
      for (const [path, text] of files) await writeInside(join(job, 'repo'), path, text);
      const { stdout } = await run('docker', describeRun(this.image, name, job), {
        signal,
        timeout: TIMEOUT_MS,
        maxBuffer: MAX_OUTPUT_BYTES,
      });
      return output.parse(JSON.parse(stdout));
    } catch (error) {
      signal.throwIfAborted();
      // The original can contain code under review, so leave it out.
      throw new RecorderError('The recorder did not work.');
    } finally {
      // Stopping the command does not stop the container.
      await run('docker', ['rm', '--force', name]).catch(() => {});
      if (directory) await rm(directory, { recursive: true, force: true });
      release();
    }
  }
}

export function describeRun(image: string, name: string, job: string): string[] {
  return [
    ...['run', '--rm', '--init', '--name', name, '--pull', 'never'],
    // Code under review can do whatever it wants in there, but it reaches nothing.
    ...['--network', 'none', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges'],
    ...['--read-only', '--tmpfs', '/tmp:size=256m,mode=1777', '--user', '1000:1000'],
    ...['--memory', '1g', '--memory-swap', '1g', '--cpus', '2', '--pids-limit', '256', '--log-driver', 'none'],
    ...['--mount', `type=bind,source=${job},target=/job,readonly`],
    image,
  ];
}

/** Write a file of the repository. Its path comes from GitHub, so make sure that it stays in the folder. */
async function writeInside(root: string, path: string, text: string): Promise<void> {
  const target = join(root, path);
  if (relative(root, target).startsWith('..')) return;
  await mkdir(dirname(target), { recursive: true, mode: 0o755 });
  await writeFile(target, text, { mode: 0o644 });
}

let running = 0;
const waiting: (() => void)[] = [];

/** Wait until another container may start. Returns the function that makes room for the next one. */
async function reserveContainer(): Promise<() => void> {
  // The one that ends hands its place over, so the count stays the same.
  if (running >= MAX_CONTAINERS) await new Promise<void>((resolve) => waiting.push(resolve));
  else running++;
  return () => {
    const next = waiting.shift();
    if (next) next();
    else running--;
  };
}
