import { spawn } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CLAUDE_CODE } from '../inference/claude-code-client.js';
import { CODEX } from '../inference/codex-client.js';
import { pickVariables } from '../inference/run-tool.js';

export type ToolName = 'claudeCode' | 'codex';

/** From the documentation of each tool. Both install into the home directory, so they need no sudo. */
const INSTALLERS: Record<ToolName, string> = {
  claudeCode: 'curl -fsSL https://claude.ai/install.sh | bash',
  codex: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh',
};
const INSTALL_TIMEOUT_MS = 5 * 60 * 1000;

const SIGN_INS = {
  claudeCode: { tool: CLAUDE_CODE, args: ['auth', 'login'], hosts: ['claude.com', 'claude.ai'] },
  codex: { tool: CODEX, args: ['login'], hosts: ['auth.openai.com'] },
};
const POLL_MS = 300;

/** Run the official installer of a tool. Returns whether it succeeded. */
export function installTool(name: ToolName, signal: AbortSignal): Promise<boolean> {
  const { done } = start('bash', ['-o', 'pipefail', '-c', INSTALLERS[name]], {
    signal: AbortSignal.any([signal, AbortSignal.timeout(INSTALL_TIMEOUT_MS)]),
    // Codex would otherwise ask whether to start.
    env: { ...pickVariables([]), CODEX_NON_INTERACTIVE: '1' },
  });
  return done;
}

/**
 * Start the tool's own sign-in, and report the page that it wants to open. The browser of the user opens the page
 * instead, and the provider then sends the answer straight to the tool, which listens on localhost. Slopslap sees
 * neither a code nor a key (ADR 0021). Returns whether the tool is signed in.
 */
export async function signInToTool(
  name: ToolName,
  onPage: (url: string) => Promise<void>,
  signal: AbortSignal,
): Promise<boolean> {
  const { tool, args, hosts } = SIGN_INS[name];
  const directory = await mkdtemp(join(tmpdir(), 'slopslap-'));
  try {
    const page = join(directory, 'page');
    const programs = join(directory, 'bin');
    await mkdir(programs);
    // Takes the place of the browser. A tool either follows BROWSER, or looks for one of these programs.
    const script = `#!/bin/sh\nfor last; do :; done\nprintf '%s\\n' "$last" >'${page}.new' && mv '${page}.new' '${page}'\n`;
    for (const program of ['browser', 'xdg-open', 'wslview']) {
      await writeFile(join(programs, program), script);
      await chmod(join(programs, program), 0o755);
    }
    const variables = pickVariables([...tool.variables]);
    const env = { ...variables, BROWSER: join(programs, 'browser'), PATH: `${programs}:${variables.PATH ?? ''}` };
    const run = start(tool.command, args, { signal, env, cwd: directory });
    let isReported = false;
    while (!run.hasEnded()) {
      const url = isReported ? '' : await readFile(page, 'utf8').catch(() => '');
      if (url && !isReported) {
        isReported = true;
        // Anything else could lead the operator to a wrong page.
        if (!isSignInPage(url.trim(), hosts)) run.stop();
        else await onPage(url.trim());
      }
      await Promise.race([run.done, new Promise((resolve) => setTimeout(resolve, POLL_MS))]);
    }
    return await run.done;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

/** Whether the page belongs to the provider, and sends its answer to this machine. */
export function isSignInPage(text: string, hosts: string[]): boolean {
  if (!URL.canParse(text)) return false;
  const url = new URL(text);
  const answer = url.searchParams.get('redirect_uri') ?? '';
  return (
    url.protocol === 'https:' &&
    hosts.includes(url.hostname) &&
    URL.canParse(answer) &&
    ['localhost', '127.0.0.1'].includes(new URL(answer).hostname)
  );
}

interface Options {
  signal: AbortSignal;
  env: Record<string, string>;
  cwd?: string;
}

/** Start a program in a process group of its own. What it prints is not kept, because it could name an account. */
function start(command: string, args: string[], { signal, env, cwd = tmpdir() }: Options) {
  signal.throwIfAborted();
  const child = spawn(command, args, { cwd, env, detached: true, stdio: 'ignore' });
  let hasEnded = false;
  const stop = () => {
    try {
      if (child.pid) process.kill(-child.pid, 'SIGKILL');
    } catch {
      // It has ended already.
    }
  };
  signal.addEventListener('abort', stop);
  const done = new Promise<boolean>((resolve) => {
    const end = (hasSucceeded: boolean) => {
      hasEnded = true;
      signal.removeEventListener('abort', stop);
      resolve(hasSucceeded);
    };
    child.on('error', () => end(false));
    child.on('close', (exitCode) => end(exitCode === 0));
  });
  return { done, stop, hasEnded: () => hasEnded };
}
