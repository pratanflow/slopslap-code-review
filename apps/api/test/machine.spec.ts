import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService, saveGitHubApp, updateInstallation } from '@slopslap/backend';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';
import { hasAddress } from '../src/setup/has-address.js';
import { alice, type GitHubProfile, readCookies, returnFromGitHub, signIn, WEB_URL } from './sign-in.js';

vi.mock('../src/setup/has-address.js', () => ({ hasAddress: vi.fn(async () => true) }));

const KEY = 'test-only-installation-key-long-enough';
const DOMAIN = 'slopslap.example.com';
const bob: GitHubProfile = { id: 102, login: 'bob', email: 'bob@example.com' };

let app: INestApplication;
let prisma: PrismaService;
let cookies: string;

async function start(domain?: string): Promise<void> {
  vi.stubEnv('DOMAIN', domain);
  app = (await Test.createTestingModule({ imports: [AppModule] }).compile()).createNestApplication();
  configureApp(app);
  await app.init();
  cookies = readCookies(await signIn(app, alice));
}
async function clear(): Promise<void> {
  await prisma.installation.deleteMany();
  await prisma.operator.deleteMany();
  await prisma.machine.deleteMany();
  await prisma.machineTask.deleteMany();
  await prisma.softwareUpdate.deleteMany();
}

beforeEach(async () => {
  vi.stubEnv('INSTALLATION_KEY', KEY);
  vi.stubEnv('SETUP_CODE', 'test-only-setup-code-1234');
  prisma = new PrismaService({ databaseUrl: process.env.DATABASE_URL! });
  await clear();
  await prisma.auditEvent.deleteMany();
  await prisma.user.deleteMany();
  const privateKey = readFileSync(process.env.GITHUB_APP_PRIVATE_KEY_PATH!, 'utf8');
  await saveGitHubApp(prisma, KEY, { appId: '7', slug: 's', clientId: 'c', clientSecret: 'x', privateKey, webhookSecret: null });
  await updateInstallation(prisma, { operatorGithubId: String(alice.id) });
});
afterEach(async () => {
  await app.close();
  await clear();
  await prisma.$disconnect();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

type Method = 'get' | 'post' | 'put' | 'delete';
const call = (method: Method, path: string, body?: object, session = cookies, origin = WEB_URL) =>
  request(app.getHttpServer())[method](path).set('Cookie', session).set('Origin', origin).send(body);
const show = async () => (await call('get', '/operations/machine')).body;
const addMachine = () =>
  prisma.machine.create({ data: { seenAt: new Date(), diskFreeBytes: 50_000_000_000n, backups: [{ name: 'a.backup' }] } });
const readTask = () => prisma.machineTask.findUnique({ where: { id: 1 } });

describe('FR-SETUP-006: the settings of the machine', () => {
  beforeEach(() => start());

  it('changes nothing if the installer did not install Slopslap', async () => {
    expect(await show()).toMatchObject({ isManaged: false, isWorkerRunning: false, domain: null, task: null });
    await call('post', '/operations/machine/restart').expect(409);
    expect(await readTask()).toBeNull();
  });

  it('shows the machine, and whether the worker still reports', async () => {
    await addMachine();
    expect(await show()).toMatchObject({
      isManaged: true,
      isWorkerRunning: true,
      diskFreeBytes: 50_000_000_000,
      localUrl: WEB_URL,
      backups: [{ name: 'a.backup' }],
    });
    await prisma.machine.updateMany({ data: { seenAt: new Date(Date.now() - 61_000) } });
    expect(await show()).toMatchObject({ isWorkerRunning: false });
  });

  it('leaves one task at a time for the worker, and records who asked', async () => {
    await addMachine();
    await call('put', '/operations/machine/domain', { domain: DOMAIN }).expect(202);
    const task = { kind: 'domain', domain: DOMAIN, status: 'running', step: 'prepare', detail: null };
    expect((await show()).task).toEqual(task);
    expect(await readTask()).toMatchObject({ requestedAt: expect.any(Date) });
    await call('post', '/operations/machine/backups').expect(409);

    await prisma.softwareUpdate.create({ data: { version: '0123456789ab', releaseTag: 'v2' } });
    await call('post', '/operations/update').expect(409);
    await prisma.machineTask.updateMany({ data: { status: 'failed', step: 'certificate', detail: 'Timeout' } });
    expect((await show()).task).toMatchObject({ status: 'failed', step: 'certificate', detail: 'Timeout' });
    await call('post', '/operations/update').expect(202);
    await call('post', '/operations/machine/restart').expect(409);

    const changes = await prisma.auditEvent.findMany({ where: { action: 'configure' } });
    expect(changes).toHaveLength(2);
    expect(changes.every(({ actorId }) => actorId)).toBe(true);
  });

  it.each(['example', 'a.com;reboot', 'a.com\nX=1', 'http://a.com', 'A.com', '10.0.0.1', '-a.com', '', 7])(
    'refuses the domain %j',
    async (domain) => {
      await addMachine();
      await call('put', '/operations/machine/domain', { domain }).expect(400);
      expect(await readTask()).toBeNull();
    },
  );

  it('refuses a domain that points nowhere, and can always stop using one', async () => {
    await addMachine();
    vi.mocked(hasAddress).mockResolvedValueOnce(false);
    await call('put', '/operations/machine/domain', { domain: DOMAIN }).expect(422);
    await call('put', '/operations/machine/domain', { domain: null }).expect(202);
    expect(await readTask()).toMatchObject({ kind: 'domain', domain: null });
  });

  it('saves when to back up', async () => {
    for (const hour of [-1, 24, 1.5, '3', undefined]) {
      await call('put', '/operations/machine/backups/schedule', { hour }).expect(400);
    }
    await call('put', '/operations/machine/backups/schedule', { hour: 3 }).expect(204);
    expect((await show()).backupHour).toBe(3);
    await call('put', '/operations/machine/backups/schedule', { hour: null }).expect(204);
    expect((await show()).backupHour).toBeNull();
  });

  it('finds the page of the GitHub App', async () => {
    const answer = (type: string) => async () => Response.json({ slug: 'my-app', owner: { login: 'acme', type } });
    const find = async () => (await call('get', '/operations/machine/github-app')).body.page;
    vi.stubGlobal('fetch', answer('User'));
    expect(await find()).toBe('https://github.com/settings/apps/my-app');
    vi.stubGlobal('fetch', answer('Organization'));
    expect(await find()).toBe('https://github.com/organizations/acme/settings/apps/my-app');
    vi.stubGlobal('fetch', async () => new Response(null, { status: 500 }));
    expect(await find()).toBeNull();
  });

  it('is only for operators, and only from the dashboard', async () => {
    await addMachine();
    const others = readCookies(await signIn(app, bob));
    await call('get', '/operations/machine', undefined, others).expect(404);
    await call('get', '/operations/operators', undefined, others).expect(404);
    await call('post', '/operations/operators', { login: 'bob' }, others).expect(404);
    await call('post', '/operations/machine/restart', {}, others).expect(404);
    await call('post', '/operations/machine/restart', {}, cookies, 'https://attacker.example').expect(403);
    expect(await readTask()).toBeNull();
  });
});

describe('FR-SETUP-006: operators', () => {
  beforeEach(() => start());
  const list = async (session = cookies) => (await call('get', '/operations/operators', undefined, session)).body.operators;
  const stubPerson = (status: number, body: object = {}) =>
    vi.stubGlobal('fetch', async () => Response.json(body, { status }));

  it('adds and removes somebody by the name on GitHub', async () => {
    const session = readCookies(await signIn(app, bob));
    stubPerson(200, { id: 102, login: 'bob', type: 'User' });
    await call('post', '/operations/operators', { login: 'BOB' }).expect(204);
    expect(await list()).toEqual([
      { githubId: '101', name: 'alice', isYou: true, canRemove: false },
      { githubId: '102', name: 'bob', isYou: false, canRemove: true },
    ]);
    expect((await call('get', '/me', undefined, session)).body.isOperator).toBe(true);
    // Nobody can lock themselves out, or remove the person who set Slopslap up.
    await call('delete', '/operations/operators/102', undefined, session).expect(409);
    await call('delete', '/operations/operators/101', undefined, session).expect(404);

    await call('delete', '/operations/operators/102').expect(204);
    await call('get', '/operations/operators', undefined, session).expect(404);
  });

  it('adds only people that GitHub knows', async () => {
    await call('post', '/operations/operators', { login: '../orgs' }).expect(400);
    stubPerson(404);
    await call('post', '/operations/operators', { login: 'nobody' }).expect(404);
    stubPerson(200, { id: 9, login: 'acme', type: 'Organization' });
    await call('post', '/operations/operators', { login: 'acme' }).expect(404);
    stubPerson(403);
    await call('post', '/operations/operators', { login: 'bob' }).expect(502);
    expect(await prisma.operator.count()).toBe(0);
  });
});

describe('FR-SETUP-006: at the domain', () => {
  beforeEach(() => start(DOMAIN));
  const origin = `https://${DOMAIN}`;
  /** As the proxy passes it on, which removes "/backend". */
  const at = (test: request.Test) => test.set('Host', DOMAIN).set('X-Forwarded-Proto', 'https');

  it('signs people in there, with cookies that need HTTPS', async () => {
    const begin = await at(call('post', '/api/auth/sign-in/social', { provider: 'github', callbackURL: origin }, '', origin));
    expect(begin.status).toBe(200);
    const url = new URL(begin.body.url);
    expect(url.searchParams.get('redirect_uri')).toBe(`${origin}/backend/api/auth/callback/github`);

    const state = url.searchParams.get('state')!;
    const end = await at(returnFromGitHub(app, readCookies(begin), { code: 'test-code', state }));
    expect(end.headers.location).toBe(origin);
    const cookie = String(end.headers['set-cookie']);
    expect(cookie).toMatch(/__Secure-[^;]*session_token=[^;]+;[^,]*Secure/);

    const session = readCookies(end);
    expect((await at(call('get', '/me', undefined, session))).body).toMatchObject({ name: 'alice', isOperator: true });
    const machine = await at(call('get', '/operations/machine', undefined, session));
    expect(machine.body).toMatchObject({ domain: DOMAIN, callbackUrl: `${origin}/backend/api/auth/callback/github` });
    await at(call('post', '/api/auth/sign-out', {}, session, origin)).expect(200);
    await at(call('get', '/me', undefined, session)).expect(401);
  });

  it('still works at the usual address', async () => {
    expect((await call('get', '/me')).body.name).toBe('alice');
    const { body } = await call('post', '/api/auth/sign-in/social', { provider: 'github' }, '');
    expect(new URL(body.url).searchParams.get('redirect_uri')).toBe(`${process.env.API_URL}/api/auth/callback/github`);
  });

  it('accepts changes from both addresses, and from no other', async () => {
    const change = (from: string) => call('put', '/operations/machine/backups/schedule', { hour: 1 }, cookies, from);
    await change(origin).expect(204);
    await change(WEB_URL).expect(204);
    await change('http://slopslap.example.com').expect(403);
    await change('https://evil.slopslap.example.com').expect(403);
    expect((await change(origin)).headers['access-control-allow-origin']).toBe(origin);
  });
});
