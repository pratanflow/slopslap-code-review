import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { InferenceError, TransientInferenceError } from './inference-client.js';

const TIMEOUT_MS = 6 * 60 * 1000;
/** Each process of an AI tool needs a few hundred megabytes of memory. */
const MAX_PROCESSES = 4;
/** An answer is much shorter. A tool that writes more is repeating itself. */
const MAX_OUTPUT_LENGTH = 20 * 1024 * 1024;

/**
 * What a tool may know of the environment. Everything else stays with Slopslap, such as the database password and the
 * key of the GitHub App.
 */
const SHARED_VARIABLES = [
  ...['PATH', 'HOME', 'USER', 'LOGNAME', 'LANG', 'LC_ALL', 'TMPDIR', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME'],
  ...['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'NO_PROXY', 'no_proxy'],
  ...['NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'SSL_CERT_DIR'],
];

export interface ToolRun {
  /** For messages, such as "Codex". */
  name: string;
  command: string;
  /** Other users of the machine can see the arguments, so they must not contain code. */
  args: string[];
  /** The code under review. */
  input: string;
  /** Files with instructions for the tool, by name. The arguments refer to them as "../name". */
  files?: Record<string, string>;
  /** Variables that the tool needs in addition, such as its own API key. */
  variables?: string[];
  env?: Record<string, string>;
}

export interface ToolResult {
  /** What the tool printed. */
  output: string;
  hasSucceeded: boolean;
}

/** Start an installed AI tool in an empty folder (ADR 0021). */
export async function runTool(run: ToolRun, signal: AbortSignal): Promise<ToolResult> {
  const release = await reserveProcess(signal);
  try {
    const directory = await mkdtemp(join(tmpdir(), 'slopslap-'));
    try {
      const empty = join(directory, 'empty');
      await mkdir(empty);
      for (const [name, text] of Object.entries(run.files ?? {})) await writeFile(join(directory, name), text);
      return await start(run, empty, signal);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  } finally {
    release();
  }
}

function start({ name, command, args, input, variables = [], env }: ToolRun, cwd: string, signal: AbortSignal) {
  return new Promise<ToolResult>((resolve, reject) => {
    signal.throwIfAborted();
    // Its own process group, so that stopping it also stops the processes that it started.
    const child = spawn(command, args, { cwd, env: { ...pickVariables(variables), ...env }, detached: true });
    const stop = () => {
      try {
        if (child.pid) process.kill(-child.pid, 'SIGKILL');
      } catch {
        // It has ended already.
      }
    };
    let failure: Error | undefined;
    const fail = (error: Error) => {
      failure ??= error;
      stop();
    };
    const abort = () => fail(signal.reason as Error);
    const timer = setTimeout(() => fail(new TransientInferenceError(`${name} did not answer in time.`)), TIMEOUT_MS);
    signal.addEventListener('abort', abort);
    const end = (settle: () => void) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      settle();
    };

    let output = '';
    child.stdout.setEncoding('utf8').on('data', (text: string) => {
      output += text;
      if (output.length > MAX_OUTPUT_LENGTH) fail(new InferenceError(`${name} answered too much.`));
    });
    // It can repeat the code, so it must not reach a log.
    child.stderr.resume();
    // The tool may end before it read everything. Its output says why.
    child.stdin.on('error', () => {}).end(input);
    child.on('error', () => end(() => reject(failure ?? new InferenceError(`${name} cannot be started.`))));
    child.on('close', (exitCode) => {
      // Whatever the tool left running.
      stop();
      end(() => (failure ? reject(failure) : resolve({ output, hasSucceeded: exitCode === 0 })));
    });
  });
}

export function pickVariables(more: string[]): Record<string, string> {
  const names = [...SHARED_VARIABLES, ...more];
  return Object.fromEntries(names.flatMap((name) => (process.env[name] ? [[name, process.env[name]]] : [])));
}

let running = 0;
const waiting: (() => void)[] = [];

/** Wait until another process may start. Returns the function that makes room for the next one. */
async function reserveProcess(signal: AbortSignal): Promise<() => void> {
  // The one that ends hands its place over, so the count stays the same.
  if (running >= MAX_PROCESSES) await new Promise<void>((resolve) => waiting.push(resolve));
  else running++;
  const release = () => {
    const next = waiting.shift();
    if (next) next();
    else running--;
  };
  if (signal.aborted) {
    release();
    signal.throwIfAborted();
  }
  return release;
}

/** Return the version of an installed tool. Throws if it cannot be started. */
export async function readVersion(
  tool: Pick<ToolRun, 'name' | 'command' | 'variables'>,
  signal: AbortSignal,
): Promise<string | undefined> {
  const { output } = await runTool({ ...tool, args: ['--version'], input: '' }, signal);
  return /\d+\.\d+\.\S+/.exec(output)?.[0];
}

/** Read the lines that are JSON objects. A tool can also print warnings. */
export function readEvents(output: string): Record<string, unknown>[] {
  return output.split('\n').flatMap((line) => {
    try {
      const event: unknown = JSON.parse(line);
      return event && typeof event === 'object' ? [event as Record<string, unknown>] : [];
    } catch {
      return [];
    }
  });
}
