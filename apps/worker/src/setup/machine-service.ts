import { execFile } from 'node:child_process';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * The service of the machine that does what the worker cannot do itself (ADR 0023 and ADR 0025). Both share a
 * directory. The file "request" asks for something: nothing in it asks for an update, and a word for another task.
 * systemd notices it at once. deploy/linux/slopslap.sh has the other side.
 */
export async function requestWork(directory: string, task = ''): Promise<boolean> {
  try {
    // Fails if the last request is still waiting.
    await writeFile(join(directory, 'request'), task, { flag: 'wx' });
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw error;
  }
}

/** The request that nobody has taken yet, and since when it waits. */
export async function readRequest(directory: string): Promise<{ task: string; ageMs: number } | null> {
  const path = join(directory, 'request');
  const file = await stat(path).catch(ignoreMissing);
  const task = file && (await readFile(path, 'utf8').catch(ignoreMissing));
  return file && task !== undefined ? { task, ageMs: Date.now() - file.mtimeMs } : null;
}

export async function readText(directory: string, name: string): Promise<string> {
  return (await readFile(join(directory, name), 'utf8').catch(ignoreMissing)) ?? '';
}

export function ignoreMissing(error: NodeJS.ErrnoException): undefined {
  if (error.code !== 'ENOENT') throw error;
}

/** Whether the service does something. systemd calls it "activating" until it has finished. */
export function isServiceBusy(): Promise<boolean> {
  return new Promise((resolve) => {
    // It also reports the other states with an exit code.
    execFile('systemctl', ['is-active', 'slopslap-update.service'], (_, output) =>
      resolve(output.trim() === 'activating'),
    );
  });
}
