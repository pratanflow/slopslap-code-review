import { createPrivateKey, createPublicKey } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type BackendConfig, PrismaService } from '@slopslap/backend';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { type Database, createBackup, deleteOldBackups, restoreBackup } from '../../../packages/backend/src/backup/backup.js';
import { createBackupKeys } from '../../../packages/backend/src/backup/encryption.js';
import { createEmptyDatabase } from '../../../packages/backend/test/create-test-database.js';
import { ExpiredRepositories } from '../src/access/expired-repositories.js';
import { certificate, certificateKey } from './self-signed.js';

const DAY_MS = 86_400_000;
const NOW = new Date('2027-01-31T10:20:30Z');
const later = (days: number, ms = 0) => new Date(NOW.getTime() + days * DAY_MS + ms);
const container = process.env.BACKUP_POSTGRES_CONTAINER || null;
const passphrase = 'only-for-tests';
const keys = createBackupKeys(passphrase);
const publicKey = createPublicKey(keys.publicKey);
const privateKey = createPrivateKey({ key: keys.privateKey, passphrase });
const connect = (databaseUrl: string) => new PrismaService({ databaseUrl } as BackendConfig);

let source: Database;
let target: Database;
let directory: string;
let backup: string;
let prisma: PrismaService;

describe.skipIf(process.env.WITHOUT_BACKUP_TOOLS)('NFR-SEC-003: encrypted backups', () => {
  beforeAll(async () => {
    source = { url: process.env.DATABASE_URL!, container };
    prisma = connect(source.url);
    await prisma.repository.deleteMany();
    await prisma.user.deleteMany();
    const names = { installationId: '555', owner: 'acme' };
    const review = { headSha: 'a', trace: { create: { attempt: 1, operation: 'attempt', outcome: 'succeeded', startedAt: NOW, finishedAt: NOW } } } as const;
    const pullRequests = { create: { number: 7, reviews: { create: review } } };
    await prisma.repository.create({ data: { ...names, githubId: '1', name: 'MARKER-shop', pullRequests } });
    // Its data must be deleted one day after the backup.
    await prisma.repository.create({ data: { ...names, githubId: '2', name: 'gone', disconnectedAt: later(-29) } });
    const session = { id: 's', token: 'MARKER-token', expiresAt: later(1) };
    const times = { createdAt: NOW, updatedAt: NOW };
    await prisma.user.create({ data: { id: 'u', name: 'Alice', email: 'a@example.com', sessions: { create: { ...session, ...times } }, ...times } });
    directory = mkdtempSync(join(tmpdir(), 'slopslap-backup-'));
    backup = await createBackup(source, directory, publicKey, NOW);
  });
  beforeEach(async () => {
    target = { url: await createEmptyDatabase('slopslap_test_restore'), container };
  });
  afterAll(() => prisma.$disconnect());

  it('restores the data, but no sessions and traces', async () => {
    await restoreBackup(target, backup, privateKey, NOW);
    const restored = connect(target.url);
    try {
      expect(await restored.repository.findMany({ orderBy: { githubId: 'asc' } })).toEqual(
        await prisma.repository.findMany({ orderBy: { githubId: 'asc' } }),
      );
      expect(await restored.review.count()).toBe(1);
      expect(await restored.user.count()).toBe(1);
      expect(await restored.session.count()).toBe(0);
      expect(await restored.traceEvent.count()).toBe(0);
      // The deadline of a disconnected repository still counts.
      await new ExpiredRepositories(restored).deleteExpired(later(1));
      expect(await restored.repository.findMany()).toMatchObject([{ githubId: '1' }]);
    } finally {
      await restored.$disconnect();
    }
  });

  it('writes one file that shows nothing', () => {
    expect(backup).toBe(join(directory, 'slopslap-2027-01-31T10-20-30Z.backup'));
    expect(readdirSync(directory)).toEqual(['slopslap-2027-01-31T10-20-30Z.backup']);
    // "PGDMP" is the start of an unencrypted dump.
    expect(readFileSync(backup).toString('latin1')).not.toMatch(/MARKER|PGDMP|acme/);
    expect(keys.privateKey).toContain('ENCRYPTED PRIVATE KEY');
  });

  it('cannot be read with another key', async () => {
    const other = createBackupKeys(passphrase).privateKey;
    const restore = restoreBackup(target, backup, createPrivateKey({ key: other, passphrase }), NOW);
    await expect(restore).rejects.toThrow('does not belong');
  });

  it.each<[string, (bytes: Buffer) => Buffer, string]>([
    ['time', (bytes) => bytes.fill(bytes[25]! ^ 1, 25, 26), 'damaged'],
    ['content', (bytes) => bytes.fill(bytes.at(-100)! ^ 1, bytes.length - 100, bytes.length - 99), 'damaged'],
    ['end', (bytes) => bytes.subarray(0, -1), 'damaged'],
    ['length', (bytes) => bytes.subarray(0, 100), 'not a complete'],
    ['start', () => Buffer.from('PGDMP and much more than the few bytes of a header'), 'not a backup'],
  ])('refuses a file with a changed %s, and restores nothing', async (name, change, message) => {
    const path = join(mkdtempSync(join(tmpdir(), 'slopslap-backup-')), name);
    writeFileSync(path, change(readFileSync(backup)));
    await expect(restoreBackup(target, path, privateKey, NOW)).rejects.toThrow(message);
    const untouched = connect(target.url);
    await expect(untouched.repository.count()).rejects.toThrow();
    await untouched.$disconnect();
  });

  it('refuses a database with data, and a backup from before the last 14 days', async () => {
    await expect(restoreBackup(source, backup, privateKey, NOW)).rejects.toThrow('not empty');
    await expect(restoreBackup(target, backup, privateKey, later(14))).rejects.toThrow('older than 14 days');
    await restoreBackup(target, backup, privateKey, later(14, -1));
  });

  it('leaves no file behind if the dump fails', async () => {
    const empty = mkdtempSync(join(tmpdir(), 'slopslap-backup-'));
    const missing = { url: target.url.replace('slopslap_test_restore', 'slopslap_test_missing'), container };
    await expect(createBackup(missing, empty, publicKey, NOW)).rejects.toThrow('pg_dump failed');
    expect(readdirSync(empty)).toEqual([]);
  });

  it('deletes backups after 14 days, and no other files', async () => {
    const old = mkdtempSync(join(tmpdir(), 'slopslap-backup-'));
    const names = ['slopslap-2027-01-17T10-20-30Z.backup', 'slopslap-2027-01-17T10-20-31Z.backup', 'notes-2020.backup'];
    for (const name of names) writeFileSync(join(old, name), '');
    await deleteOldBackups(old, NOW);
    expect(names.map((name) => existsSync(join(old, name)))).toEqual([false, true, true]);
  });
});

describe('NFR-SEC-003: encrypted transport', () => {
  it('sends nothing to a server without a valid certificate', async () => {
    let requests = 0;
    const server = createServer({ cert: certificate, key: certificateKey }, (_, response) => {
      requests++;
      response.end();
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const url = `https://localhost:${(server.address() as AddressInfo).port}`;
    await expect(fetch(url, { method: 'POST', body: 'code' })).rejects.toMatchObject({ cause: { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' } });
    expect(requests).toBe(0);
    server.close();
  });
});
