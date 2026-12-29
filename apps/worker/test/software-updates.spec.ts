import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PrismaService } from '@slopslap/backend';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadBaseConfig } from '../src/config/config.js';
import { SoftwareUpdates } from '../src/setup/software-updates.js';

const VERSION = '0123456789ab';
const prisma = new PrismaService(loadBaseConfig(process.env));

let home: string;
let updates: SoftwareUpdates;
let answers: Record<string, unknown>;
const request = () => join(home, 'update', 'request');
const state = () => join(home, 'update', 'state');

beforeEach(async () => {
  await prisma.softwareUpdate.deleteMany();
  home = mkdtempSync(join(tmpdir(), 'software-updates-'));
  mkdirSync(join(home, 'update'));
  // The real one of this machine is not found.
  vi.stubEnv('PATH', home);
  setService('inactive');
  answers = { '/releases/latest': { tag_name: 'v2', name: 'Version 2', body: 'Faster.' }, [`/compare/${VERSION}...v2`]: { status: 'ahead' } };
  vi.stubGlobal('fetch', async (url: string) => {
    const answer = answers[url.replace(/^.*slopslap-code-review|\?.*$/g, '')];
    return answer ? Response.json(answer) : new Response(null, { status: 404 });
  });
  updates = start(VERSION);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
afterAll(() => prisma.$disconnect());

const start = (version: string) =>
  new SoftwareUpdates(loadBaseConfig({ ...process.env, SLOPSLAP_HOME: home, SLOPSLAP_VERSION: version }), prisma);
/** What systemctl says about the service that updates Slopslap. */
function setService(status: string): void {
  writeFileSync(join(home, 'systemctl'), `#!/bin/sh\necho ${status}\n[ ${status} = active ]\n`);
  chmodSync(join(home, 'systemctl'), 0o755);
}
const read = () => prisma.softwareUpdate.findUniqueOrThrow({ where: { id: 1 } });
const step = async () => {
  await updates.step();
  return read();
};
const ask = () =>
  prisma.softwareUpdate.update({ where: { id: 1 }, data: { requestedAt: new Date(), status: 'running', step: 'download' } });

describe('FR-SETUP-005: find a new release', () => {
  it('reports the newest release', async () => {
    const release = { releaseTag: 'v2', releaseName: 'Version 2', releaseNotes: 'Faster.' };
    expect(await step()).toMatchObject({ version: VERSION, ...release, status: null });
  });

  it.each(['identical', 'behind', 'diverged'])('reports nothing if the release is %s', async (status) => {
    answers[`/compare/${VERSION}...v2`] = { status };
    expect(await step()).toMatchObject({ version: VERSION, releaseTag: null });
  });

  it('reports nothing before the first release', async () => {
    answers = {};
    expect(await step()).toMatchObject({ version: VERSION, releaseTag: null });
  });

  it('asks GitHub once an hour, also after a failure', async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 500 }));
    vi.stubGlobal('fetch', fetch);
    await expect(updates.step()).rejects.toThrow('500');
    await updates.step();
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('forgets the release that the previous version found', async () => {
    await step();
    answers = {};
    updates = start('ba9876543210');
    expect(await step()).toMatchObject({ version: 'ba9876543210', releaseTag: null });
  });

  it('does nothing if the installer did not start the worker', async () => {
    updates = new SoftwareUpdates(loadBaseConfig({ ...process.env, SLOPSLAP_HOME: undefined }), prisma);
    updates.start();
    await updates.onApplicationShutdown();
    expect(await prisma.softwareUpdate.count()).toBe(0);
  });
});

describe('FR-SETUP-005: update from the dashboard', () => {
  beforeEach(async () => void (await step()));

  it('passes the request on once, without any content', async () => {
    writeFileSync(state(), 'finished\n');
    await ask();
    expect(await step()).toMatchObject({ requestedAt: null, status: 'running', step: 'download' });
    expect(readFileSync(request(), 'utf8')).toBe('');
  });

  it('reports each step, and the result', async () => {
    setService('activating');
    for (const name of ['download', 'build', 'backup', 'migrate', 'start']) {
      writeFileSync(state(), `running ${name}\n`);
      expect(await step()).toMatchObject({ status: 'running', step: name });
    }
    setService('inactive');
    writeFileSync(state(), 'finished\n');
    expect(await step()).toMatchObject({ status: 'finished', step: null });
    writeFileSync(state(), 'failed migrate\n');
    expect(await step()).toMatchObject({ status: 'failed', step: 'migrate' });
  });

  it('notices an update that ended without a result', async () => {
    writeFileSync(state(), 'running build\n');
    expect(await step()).toMatchObject({ status: 'failed', step: 'interrupted' });
    expect(await step()).toMatchObject({ status: 'failed', step: 'interrupted' });
  });

  it('takes a request back that nobody notices', async () => {
    await ask();
    await step();
    const longAgo = Date.now() / 1000 - 120;
    utimesSync(request(), longAgo, longAgo);
    expect(await step()).toMatchObject({ status: 'failed', step: 'interrupted' });
    expect(existsSync(request())).toBe(false);
  });
});
