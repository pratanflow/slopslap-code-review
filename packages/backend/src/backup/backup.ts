import { spawn } from 'node:child_process';
import type { KeyObject } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, readdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';
import { BackupError, encryptBackup, openBackup } from './encryption.js';

/**
 * How long a backup is kept and may be restored. It must stay below the 30 days after which the data of a disconnected
 * repository is deleted. Then a backup always knows that the repository was disconnected, and the deletion runs again.
 */
export const BACKUP_RETENTION_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * Tables whose rows stay out of a backup. A restored session would undo a sign-out, and traces must not outlive their
 * 14 days in a backup. What the worker says about its machine may be wrong for the next one.
 */
const LEFT_OUT = ['Session', 'Verification', 'TraceEvent', 'Alert', 'Machine', 'MachineTask'];
const FILE_NAME = /^slopslap-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})Z\.backup$/;

export interface Database {
  url: string;
  /** The Docker container of the database server, whose tools have the right version. Null to use installed ones. */
  container: string | null;
}

/** Save the database as an encrypted file, delete backups that are too old, and return the path of the new one. */
export async function createBackup(database: Database, directory: string, publicKey: KeyObject, now: Date): Promise<string> {
  await mkdir(directory, { recursive: true });
  const path = join(directory, `slopslap-${now.toISOString().slice(0, 19).replaceAll(':', '-')}Z.backup`);
  // Nobody should mistake half a backup for a whole one.
  const unfinished = `${path}.unfinished`;
  try {
    const leftOut = LEFT_OUT.map((table) => `--exclude-table-data=public."${table}"`);
    const dump = runTool(database, 'pg_dump', ['--format=custom', '--no-owner', '--no-privileges', ...leftOut]);
    dump.stdin.end();
    const file = createWriteStream(unfinished, { mode: 0o600, flush: true });
    // Wait for both: a stopped pg_dump closes its output like a finished one.
    await Promise.all([pipeline(dump.stdout, encryptBackup(publicKey, now), file), dump.finished]);
    await rename(unfinished, path);
  } catch (error) {
    await rm(unfinished, { force: true });
    throw error;
  }
  await deleteOldBackups(directory, now);
  return path;
}

export async function deleteOldBackups(directory: string, now: Date): Promise<void> {
  for (const name of await readdir(directory)) {
    const [, day, hour, minute, second] = FILE_NAME.exec(name) ?? [];
    if (!day) continue;
    const createdAt = new Date(`${day}T${hour}:${minute}:${second}Z`);
    if (now.getTime() - createdAt.getTime() >= BACKUP_RETENTION_MS) await rm(join(directory, name));
  }
}

/** Fill an empty database from a backup. Either everything is restored or nothing. */
export async function restoreBackup(database: Database, path: string, privateKey: KeyObject, now: Date): Promise<void> {
  const backup = await openBackup(path, privateKey);
  if (now.getTime() - backup.createdAt.getTime() >= BACKUP_RETENTION_MS) {
    throw new BackupError('The backup is older than 14 days. It could bring back data that had to be deleted.');
  }
  if (!(await isEmpty(database.url))) throw new BackupError('The database is not empty. Restore into a new one.');
  const restore = runTool(database, 'pg_restore', [
    '--no-owner',
    '--no-privileges',
    '--exit-on-error',
    '--single-transaction',
    `--dbname=${readConnection(database.url).PGDATABASE}`,
  ]);
  restore.stdout.resume();
  await Promise.all([pipeline(backup.read(), restore.stdin), restore.finished]);
}

async function isEmpty(url: string): Promise<boolean> {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  try {
    const [row] = await prisma.$queryRaw<{ count: number }[]>`
      SELECT count(*)::int AS count FROM information_schema.tables WHERE table_schema = 'public'`;
    return row?.count === 0;
  } finally {
    await prisma.$disconnect();
  }
}

/** Run a tool of PostgreSQL. The password goes through the environment, because everyone can see the arguments. */
function runTool({ url, container }: Database, tool: string, args: string[]) {
  const { PGHOST, PGPORT, ...login } = readConnection(url);
  // Inside the container, the server is local and may have another port.
  const connection = container === null ? { PGHOST, PGPORT, ...login } : login;
  const inContainer = ['exec', '--interactive', ...Object.keys(connection).flatMap((name) => ['--env', name])];
  const [command, all] = container === null ? [tool, args] : ['docker', [...inContainer, container, tool, ...args]];
  const child = spawn(command, all, { env: { ...process.env, ...connection }, stdio: ['pipe', 'pipe', 'inherit'] });
  const finished = new Promise<void>((resolve, reject) => {
    child.once('error', () => {
      const error = new BackupError(`${command} could not be started. Is it installed?`);
      // The error does not end the streams, which would wait forever.
      child.stdin.destroy(error);
      child.stdout.destroy(error);
      reject(error);
    });
    child.once('close', (code) => (code === 0 ? resolve() : reject(new BackupError(`${tool} failed.`))));
  });
  return { stdin: child.stdin as Writable, stdout: child.stdout as Readable, finished };
}

function readConnection(url: string) {
  const { hostname, port, username, password, pathname, searchParams } = new URL(url);
  return {
    PGHOST: hostname,
    PGPORT: port || '5432',
    PGUSER: decodeURIComponent(username),
    PGPASSWORD: decodeURIComponent(password),
    PGDATABASE: decodeURIComponent(pathname.slice(1)),
    ...(searchParams.has('sslmode') && { PGSSLMODE: searchParams.get('sslmode')! }),
    ...(searchParams.has('sslrootcert') && { PGSSLROOTCERT: searchParams.get('sslrootcert')! }),
  };
}
