import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type MachineTaskKind, PrismaService, updateInstallation } from '@slopslap/backend';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadBaseConfig } from '../src/config/config.js';
import { MachineTasks } from '../src/setup/machine-tasks.js';
import { SoftwareUpdates } from '../src/setup/software-updates.js';

const prisma = new PrismaService(loadBaseConfig(process.env));
const NOON = new Date('2026-12-29T12:00:00Z');

let home: string;
let tasks: MachineTasks;
const file = (name: string) => join(home, 'update', name);

beforeEach(async () => {
  await clear();
  home = mkdtempSync(join(tmpdir(), 'machine-tasks-'));
  mkdirSync(file(''));
  mkdirSync(join(home, 'backups'));
  // The real one of this machine is not found.
  vi.stubEnv('PATH', home);
  setService('inactive');
  tasks = new MachineTasks(readConfig(), prisma);
});
afterEach(() => vi.unstubAllEnvs());
afterAll(async () => {
  await clear();
  await prisma.$disconnect();
});

const readConfig = () => loadBaseConfig({ ...process.env, SLOPSLAP_HOME: home, SLOPSLAP_VERSION: '0123456789ab' });
async function clear(): Promise<void> {
  await prisma.machine.deleteMany();
  await prisma.machineTask.deleteMany();
  await prisma.softwareUpdate.deleteMany();
  await prisma.installation.deleteMany();
}
/** What systemctl says about the service of the machine. */
function setService(status: string): void {
  writeFileSync(join(home, 'systemctl'), `#!/bin/sh\necho ${status}\n`);
  chmodSync(join(home, 'systemctl'), 0o755);
}
function saveBackup(time: string): void {
  const path = join(home, 'backups', `slopslap-${time}.backup`);
  writeFileSync(path, 'data');
  utimesSync(path, new Date(time), new Date(time));
}
const ask = (kind: MachineTaskKind, domain: string | null = null) =>
  prisma.machineTask.create({ data: { kind, domain, requestedAt: new Date(), status: 'running', step: 'prepare' } });
const step = async (now?: Date) => {
  await tasks.step(now);
  return prisma.machineTask.findUnique({ where: { id: 1 } });
};

describe('FR-SETUP-006: report the machine', () => {
  it('lists the backups, the newest first, and the free space', async () => {
    saveBackup('2026-12-27T03:00:00.000Z');
    saveBackup('2026-12-28T03:00:00.000Z');
    writeFileSync(join(home, 'backups', 'x.backup.unfinished'), '');
    await step(NOON);
    const machine = await prisma.machine.findFirstOrThrow();
    expect(machine.seenAt).toEqual(NOON);
    expect(machine.diskFreeBytes > 0n).toBe(true);
    expect(machine.backups).toEqual([
      { name: 'slopslap-2026-12-28T03:00:00.000Z.backup', size: 4, createdAt: '2026-12-28T03:00:00.000Z' },
      { name: 'slopslap-2026-12-27T03:00:00.000Z.backup', size: 4, createdAt: '2026-12-27T03:00:00.000Z' },
    ]);
  });
});

describe('FR-SETUP-006: pass a task on', () => {
  it('writes one word, and for a domain its name', async () => {
    await ask('domain', 'slopslap.example.com');
    writeFileSync(file('task-state'), 'finished\n');
    writeFileSync(file('detail'), 'An older problem\n');
    expect(await step()).toMatchObject({ requestedAt: null, status: 'running' });
    expect(readFileSync(file('request'), 'utf8')).toBe('domain slopslap.example.com');
    expect(await step()).toMatchObject({ status: 'running', detail: null });
  });

  it('reports the steps, and why it failed', async () => {
    await ask('domain', 'slopslap.example.com');
    await step();
    rmSync(file('request'));
    setService('activating');
    writeFileSync(file('task-state'), 'running certificate\n');
    expect(await step()).toMatchObject({ status: 'running', step: 'certificate' });
    setService('inactive');
    writeFileSync(file('task-state'), 'failed certificate\n');
    writeFileSync(file('detail'), 'Timeout during connect\n');
    expect(await step()).toMatchObject({ status: 'failed', step: 'certificate', detail: 'Timeout during connect' });
  });

  it('notices a task that ended without a result, or that nobody took', async () => {
    await ask('restart');
    await step();
    utimesSync(file('request'), new Date(0), new Date(0));
    setService('activating');
    expect(await step()).toMatchObject({ status: 'running' });
    setService('inactive');
    expect(await step()).toMatchObject({ status: 'failed', step: 'interrupted' });
    expect(existsSync(file('request'))).toBe(false);
  });

  it('waits for an earlier request, and does not mistake a task for an update', async () => {
    writeFileSync(file('request'), '');
    await ask('backup');
    expect(await step()).toMatchObject({ requestedAt: expect.any(Date), status: 'running' });
    rmSync(file('request'));
    await step();
    vi.stubGlobal('fetch', async () => new Response(null, { status: 404 }));
    await new SoftwareUpdates(readConfig(), prisma).step();
    vi.unstubAllGlobals();
    expect(await prisma.softwareUpdate.findFirst()).toMatchObject({ status: null });
  });

  it('saves the logs, and deletes the files', async () => {
    await ask('logs');
    await step();
    rmSync(file('request'));
    writeFileSync(file('logs-api'), `${'x'.repeat(70_000)}the end\0`);
    writeFileSync(file('logs-worker'), 'worker line');
    writeFileSync(file('task-state'), 'finished\n');
    expect(await step(NOON)).toMatchObject({ status: 'finished' });
    const { logs } = await prisma.machine.findFirstOrThrow();
    expect(logs).toMatchObject({ readAt: NOON.toISOString(), worker: 'worker line', proxy: '', api: expect.stringMatching(/^x+the end$/) });
    expect(existsSync(file('logs-api'))).toBe(false);
  });
});

describe('FR-SETUP-006: back up every day', () => {
  it('starts one when it is due, and catches up after a pause', async () => {
    saveBackup('2026-12-28T03:05:00.000Z');
    expect(await step(NOON)).toBeNull();
    await updateInstallation(prisma, { backupHour: 13 });
    // Today it is not due yet, but yesterday's is missing.
    expect(await step(NOON)).toMatchObject({ kind: 'backup', status: 'running' });
  });

  it('does not repeat one that was saved or that failed', async () => {
    await updateInstallation(prisma, { backupHour: 3 });
    saveBackup('2026-12-29T03:00:01.000Z');
    expect(await step(NOON)).toBeNull();
    const tomorrow = new Date(NOON.getTime() + 86_400_000);
    expect(await step(tomorrow)).toMatchObject({ kind: 'backup', status: 'running' });
    await prisma.machineTask.updateMany({ data: { status: 'failed', step: 'backup', requestedAt: null } });
    expect(await step(tomorrow)).toMatchObject({ status: 'failed' });
  });

  it('waits for an update', async () => {
    await updateInstallation(prisma, { backupHour: 3 });
    await prisma.softwareUpdate.create({ data: { version: 'v', status: 'running', step: 'build' } });
    expect(await step(NOON)).toBeNull();
    await prisma.softwareUpdate.updateMany({ data: { status: 'finished' } });
    expect(await step(NOON)).toMatchObject({ kind: 'backup' });
  });
});
