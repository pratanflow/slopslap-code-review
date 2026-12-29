import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { decryptSecret, PrismaService, readGitHubApp, readInstallation, saveGitHubApp } from '@slopslap/backend';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configureApp, configureSetup } from '../src/configure-app.js';
import { SetupChange } from '../src/setup/setup-change.js';
import { FirstSetupModule } from '../src/setup/setup.module.js';
import { alice, type GitHubProfile, readCookies, signIn, WEB_URL } from './sign-in.js';

const KEY = 'test-only-installation-key-long-enough';
const CODE = 'test-only-setup-code-1234';
const bob: GitHubProfile = { id: 102, login: 'bob', email: 'bob@example.com' };
const pem = readFileSync(process.env.GITHUB_APP_PRIVATE_KEY_PATH!, 'utf8').trim();
const githubApp = {
  appId: '7',
  slug: 'slopslap-7',
  clientId: 'client-7',
  clientSecret: 'CLIENT-SECRET',
  privateKey: pem,
  webhookSecret: null,
};

let app: INestApplication | undefined;
let prisma: PrismaService;

beforeEach(async () => {
  vi.stubEnv('INSTALLATION_KEY', KEY);
  vi.stubEnv('SETUP_CODE', CODE);
  // Only the browser provides them.
  for (const name of ['GITHUB_APP_ID', 'GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET', 'GITHUB_WEBHOOK_SECRET']) {
    vi.stubEnv(name, undefined);
  }
  prisma = new PrismaService({ databaseUrl: process.env.DATABASE_URL! });
  await prisma.installation.deleteMany();
  await prisma.aiTool.deleteMany();
  await prisma.aiCheck.deleteMany();
  await prisma.aiToolSetup.deleteMany();
  await prisma.softwareUpdate.deleteMany();
  await prisma.auditEvent.deleteMany();
  await prisma.user.deleteMany();
});
afterEach(async () => {
  await app?.close();
  app = undefined;
  // Other tests share the database.
  await prisma.installation.deleteMany();
  await prisma.$disconnect();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function startSetup(): Promise<void> {
  app = (await Test.createTestingModule({ imports: [FirstSetupModule] }).compile()).createNestApplication();
  configureSetup(app);
  await app.init();
}
async function startApi(): Promise<void> {
  await saveGitHubApp(prisma, KEY, githubApp);
  app = (await Test.createTestingModule({ imports: [AppModule] }).compile()).createNestApplication();
  configureApp(app);
  await app.init();
}

const http = () => request(app!.getHttpServer());
const get = (path: string, cookies = '') => http().get(path).set('Cookie', cookies);
const post = (path: string, body: object = {}, cookies = '', origin = WEB_URL) =>
  http().post(path).set('Cookie', cookies).set('Origin', origin).send(body);
const enterCode = async () => readCookies(await post('/setup/code', { code: CODE }).expect(204));
const audited = async () => (await prisma.auditEvent.findMany()).map(({ action, outcome }) => `${action} ${outcome}`);

/** Answer the requests to GitHub. */
function stubGitHub(answer: (url: string, init: RequestInit) => Response): void {
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => answer(url, init));
}
const hasChanged = () =>
  Promise.race([
    app!.get(SetupChange).happened.then(() => true),
    new Promise<boolean>((resolve) => setTimeout(resolve, 200, false)),
  ]);

describe('FR-SETUP-002: before a GitHub App is connected', () => {
  beforeEach(startSetup);

  it('shows which steps are left', async () => {
    const nothing = { isGuided: true, hasCode: false, hasGitHubApp: false, hasOperator: false, hasAi: false };
    expect((await get('/setup')).body).toEqual(nothing);
    expect((await get('/setup', await enterCode())).body).toEqual({ ...nothing, hasCode: true });
  });

  it('needs the setup code for every change', async () => {
    await post('/setup/code', { code: 'a-wrong-code-that-is-long' }).expect(403);
    await post('/setup/code', {}).expect(400);
    await post('/setup/github-app').expect(403);
    await post('/setup/github-app/manual', { appId: '7' }).expect(403);
    await post('/setup/github-app', {}, 'slopslap_setup=9999999999999.forged').expect(403);
    await post('/setup/code', { code: CODE }, '', 'https://attacker.example').expect(403);
    expect(await prisma.installation.count()).toBe(0);
    expect(await audited()).toContain('configure denied');
  });

  it('accepts the proof for one hour, and only with the same code', async () => {
    const cookies = await enterCode();
    vi.useFakeTimers({ now: Date.now() + 61 * 60_000, toFake: ['Date'] });
    try {
      await post('/setup/github-app', {}, cookies).expect(403);
    } finally {
      vi.useRealTimers();
    }
    await post('/setup/github-app', {}, cookies).expect(200);
    await app!.close();
    vi.stubEnv('SETUP_CODE', 'another-setup-code-123456');
    await startSetup();
    await post('/setup/github-app', {}, cookies).expect(403);
  });

  it('describes the GitHub App without an address that GitHub cannot reach', async () => {
    const { body } = await post('/setup/github-app', { organization: 'acme' }, await enterCode()).expect(200);

    expect(body.page).toMatch(/^https:\/\/github\.com\/organizations\/acme\/settings\/apps\/new\?state=[\w-]+$/);
    const manifest = JSON.parse(body.manifest);
    expect(manifest).toMatchObject({
      public: false,
      redirect_url: 'http://localhost:3000/setup/github-app/created',
      callback_urls: ['http://localhost:3000/api/auth/callback/github'],
    });
    // GitHub rejects the whole description if it does not know one of the names.
    expect(manifest.default_permissions).toEqual({
      administration: 'read',
      contents: 'read',
      metadata: 'read',
      pull_requests: 'write',
      members: 'read',
      emails: 'read',
    });
    expect(manifest).not.toHaveProperty('hook_attributes');
    expect(manifest.name.length).toBeLessThanOrEqual(34);
  });

  it('rejects an organization that is not a name, and webhooks without HTTPS', async () => {
    const cookies = await enterCode();
    await post('/setup/github-app', { organization: '../../evil' }, cookies).expect(400);
    await post('/setup/github-app', { receivesWebhooks: true }, cookies).expect(400);
  });

  it('receives the new App from GitHub, and starts again with it', async () => {
    const cookies = await enterCode();
    const { body } = await post('/setup/github-app', {}, cookies);
    const state = new URL(body.page).searchParams.get('state')!;
    const asked: string[] = [];
    stubGitHub((url, init) => {
      asked.push(`${init.method} ${url}`);
      const { appId, slug, clientId, clientSecret } = githubApp;
      const secrets = { client_secret: clientSecret, webhook_secret: 'unused', pem };
      return Response.json({ id: Number(appId), slug, client_id: clientId, ...secrets }, { status: 201 });
    });

    const response = await get(`/setup/github-app/created?code=one/time&state=${state}`, cookies);
    expect(response.headers.location).toBe(`${WEB_URL}/setup?connected=1`);
    expect(asked).toEqual(['POST https://api.github.com/app-manifests/one%2Ftime/conversions']);
    expect(await hasChanged()).toBe(true);
    const saved = await readInstallation(prisma);
    expect(JSON.stringify(saved)).not.toMatch(/CLIENT-SECRET|PRIVATE KEY/);
    expect(readGitHubApp(saved, KEY)).toEqual(githubApp);
  });

  it('ignores an App that somebody else created', async () => {
    const cookies = await enterCode();
    stubGitHub(() => expect.unreachable());

    const forged = await get('/setup/github-app/created?code=x&state=forged', cookies);
    expect(forged.headers.location).toBe(`${WEB_URL}/setup?problem=expired`);
    const { body } = await post('/setup/github-app', {}, cookies);
    const state = new URL(body.page).searchParams.get('state')!;
    const other = await get(`/setup/github-app/created?code=x&state=${state}`);
    expect(other.headers.location).toBe(`${WEB_URL}/setup?problem=expired`);
    expect(await prisma.installation.count()).toBe(0);
    expect(await hasChanged()).toBe(false);
  });

  it.each([
    [404, 'invalid'],
    [502, 'unavailable'],
  ])('explains an answer with status %s', async (status, problem) => {
    const cookies = await enterCode();
    const { body } = await post('/setup/github-app', {}, cookies);
    stubGitHub(() => Response.json({}, { status }));
    const response = await get(`/setup/github-app/created?code=x&state=${new URL(body.page).searchParams.get('state')}`, cookies);
    expect(response.headers.location).toBe(`${WEB_URL}/setup?problem=${problem}`);
  });

  describe('values entered by hand', () => {
    const entered = { appId: '7', clientSecret: 'CLIENT-SECRET', privateKey: pem };
    const permissions = {
      ...{ administration: 'read', contents: 'write', metadata: 'read' },
      ...{ pull_requests: 'write', members: 'read' },
    };

    it('asks GitHub for the rest', async () => {
      stubGitHub((url, init) => {
        expect(url).toBe('https://api.github.com/app');
        expect(new Headers(init.headers).get('authorization')).toMatch(/^Bearer /);
        return Response.json({ slug: 'slopslap-7', client_id: 'client-7', permissions });
      });
      await post('/setup/github-app/manual', entered, await enterCode()).expect(204);
      expect(readGitHubApp(await readInstallation(prisma), KEY)).toEqual(githubApp);
      expect(await hasChanged()).toBe(true);
    });

    it('explains what is wrong, and saves nothing', async () => {
      const cookies = await enterCode();
      const reasonOf = async (values: object) => (await post('/setup/github-app/manual', values, cookies).expect(422)).body.reason;
      stubGitHub(() => Response.json({}, { status: 401 }));
      expect(await reasonOf(entered)).toBe('invalid');
      expect(await reasonOf({ ...entered, privateKey: 'not a key' })).toBe('invalid');
      stubGitHub(() => Response.json({ slug: 's', client_id: 'c', permissions: { ...permissions, pull_requests: 'read' } }));
      expect(await reasonOf(entered)).toBe('permissions');
      await post('/setup/github-app/manual', { ...entered, appId: 'x' }, cookies).expect(400);
      expect(await prisma.installation.count()).toBe(0);
    });
  });
});

describe('FR-SETUP-002: after the GitHub App is connected', () => {
  beforeEach(startApi);

  it('uses the App for the sign-in, and accepts no webhooks without a secret', async () => {
    const { body } = await post('/api/auth/sign-in/social', { provider: 'github' });
    expect(new URL(body.url).searchParams.get('client_id')).toBe('client-7');
    await post('/webhooks/github').expect(401);
  });

  it('makes the first person with the code the operator, and nobody after that', async () => {
    const [aliceSession, bobSession] = [readCookies(await signIn(app!, alice)), readCookies(await signIn(app!, bob))];
    await get('/operations/ai', aliceSession).expect(404);
    await post('/setup/operator', {}, aliceSession).expect(403);
    const proof = await enterCode();
    await post('/setup/operator', {}, proof).expect(401);

    await post('/setup/operator', {}, `${aliceSession}; ${proof}`).expect(204);
    await post('/setup/operator', {}, `${bobSession}; ${proof}`).expect(409);
    await post('/setup/code', { code: CODE }).expect(409);
    await post('/setup/github-app/forget', {}, proof).expect(409);

    expect((await get('/me', aliceSession)).body.isOperator).toBe(true);
    expect((await get('/me', bobSession)).body.isOperator).toBe(false);
    await get('/operations/ai', aliceSession).expect(200);
    await get('/operations/ai', bobSession).expect(404);
  });

  it('can forget an App that does not work', async () => {
    await post('/setup/github-app/forget').expect(403);
    await post('/setup/github-app/forget', {}, await enterCode()).expect(204);
    expect(readGitHubApp(await readInstallation(prisma), KEY)).toBeNull();
    expect(await hasChanged()).toBe(true);
  });

  describe('FR-SETUP-005: update from the dashboard', () => {
    let cookies: string;
    beforeEach(async () => {
      cookies = readCookies(await signIn(app!, alice));
      await post('/setup/operator', {}, `${cookies}; ${await enterCode()}`).expect(204);
    });
    const show = async () => (await get('/operations/update', cookies)).body;
    const save = (more: object) => prisma.softwareUpdate.create({ data: { version: '0123456789ab', ...more } });
    const release = { releaseTag: 'v2', releaseName: 'Version 2', releaseNotes: 'Faster.' };

    it('shows a new release and asks for the update once', async () => {
      await save(release);
      const shown = { version: '0123456789ab', release: { tag: 'v2', name: 'Version 2', notes: 'Faster.' } };
      expect(await show()).toEqual({ ...shown, progress: null });
      const countChanges = async () => (await audited()).filter((event) => event === 'configure succeeded').length;
      const before = await countChanges();

      await post('/operations/update', {}, cookies).expect(202);
      expect(await show()).toEqual({ ...shown, progress: { status: 'running', step: 'download' } });
      expect(await prisma.softwareUpdate.findFirst()).toMatchObject({ requestedAt: expect.any(Date) });
      await post('/operations/update', {}, cookies).expect(409);
      expect(await countChanges()).toBe(before + 1);
    });

    it('can try again after a failure', async () => {
      await save({ ...release, status: 'failed', step: 'build' });
      expect((await show()).progress).toEqual({ status: 'failed', step: 'build' });
      await post('/operations/update', {}, cookies).expect(202);
    });

    it('has nothing to update without a release, or without the installer', async () => {
      expect(await show()).toEqual({ version: null, release: null, progress: null });
      await post('/operations/update', {}, cookies).expect(409);
      await save({});
      await post('/operations/update', {}, cookies).expect(409);
    });

    it('is only for operators, and only from the dashboard', async () => {
      await save(release);
      const others = readCookies(await signIn(app!, bob));
      await get('/operations/update', others).expect(404);
      await post('/operations/update', {}, others).expect(404);
      await post('/operations/update').expect(404);
      await post('/operations/update', {}, cookies, 'https://attacker.example').expect(403);
      expect(await prisma.softwareUpdate.findFirst()).toMatchObject({ requestedAt: null });
    });
  });

  describe('FR-SETUP-003: choose the AI', () => {
    let cookies: string;
    beforeEach(async () => {
      cookies = readCookies(await signIn(app!, alice));
      await post('/setup/operator', {}, `${cookies}; ${await enterCode()}`).expect(204);
    });
    const choose = (body: object) => http().put('/operations/ai').set('Cookie', cookies).set('Origin', WEB_URL).send(body);
    const show = async () => (await get('/operations/ai', cookies)).body;
    const check = (body: object) => post('/operations/ai/checks', body, cookies);
    /** What the worker does. */
    const finish = (failure: 'rejected' | null = null) =>
      prisma.aiCheck.updateMany({ data: { finishedAt: new Date(), failure } });

    it('shows what the worker found', async () => {
      await post('/operations/ai/scan', {}, cookies).expect(202);
      expect(await show()).toMatchObject({ isGuided: true, isScanning: true, tools: [], chosen: null, toolSetup: null, check: null });

      const models = [{ id: 'm', name: 'M', note: 'Fast' }];
      const tool = { name: 'codex' as const, version: '1.2.3', isSignedIn: false, models };
      await prisma.aiTool.create({ data: tool });
      await prisma.installation.updateMany({ data: { scannedAt: new Date() } });
      expect(await show()).toMatchObject({ isScanning: false, tools: [tool] });
      expect((await show()).installUrl).toBe('https://github.com/apps/slopslap-7/installations/new');
    });

    it('asks the worker to set a tool up', async () => {
      await post('/operations/ai/tools', { tool: 'codex' }, cookies).expect(202);
      await post('/operations/ai/tools', { tool: 'claudeCode' }, cookies).expect(202);
      expect(await prisma.aiToolSetup.count()).toBe(1);
      const waiting = { tool: 'claudeCode', signInUrl: null, isFinished: false, failure: null };
      expect((await show()).toolSetup).toEqual(waiting);
      await prisma.aiToolSetup.updateMany({ data: { finishedAt: new Date(), failure: 'signIn' } });
      expect((await show()).toolSetup).toEqual({ ...waiting, isFinished: true, failure: 'signIn' });
    });

    it('sets up only known tools, and only for operators', async () => {
      await post('/operations/ai/tools', { tool: 'openrouter' }, cookies).expect(400);
      await post('/operations/ai/tools', { tool: 'curl' }, cookies).expect(400);
      await post('/operations/ai/tools', { tool: 'codex' }, readCookies(await signIn(app!, bob))).expect(404);
      await post('/operations/ai/tools', { tool: 'codex' }, cookies, 'https://attacker.example').expect(403);
      expect(await prisma.aiToolSetup.count()).toBe(0);
    });

    it('only accepts a model that answered, and a person who read where the code goes', async () => {
      await check({ reviewAi: 'claudeCode', reviewModel: 'sonnet' }).expect(202);
      const { id: checkId } = (await show()).check;
      await choose({ checkId, hasConfirmed: true }).expect(409);
      await finish('rejected');
      await choose({ checkId, hasConfirmed: true }).expect(409);
      await finish();
      await choose({ checkId }).expect(400);
      expect((await get('/setup')).body.hasAi).toBe(false);

      await choose({ checkId, hasConfirmed: true }).expect(204);
      expect((await get('/setup')).body.hasAi).toBe(true);
      expect(await show()).toMatchObject({ chosen: { reviewAi: 'claudeCode', reviewModel: 'sonnet' }, check: null });
    });

    it('never returns the key of OpenRouter, and keeps it for another model', async () => {
      await check({ reviewAi: 'openrouter', reviewModel: 'lab/one' }).expect(400);
      await check({ reviewAi: 'openrouter', reviewModel: 'lab/one', openRouterApiKey: 'sk-or-SECRET' }).expect(202);
      await finish();
      const shown = await show();
      expect(JSON.stringify(shown)).not.toMatch(/SECRET|[kK]ey/);
      await choose({ checkId: shown.check.id, hasConfirmed: true }).expect(204);

      await check({ reviewAi: 'openrouter', reviewModel: 'lab/two' }).expect(202);
      const { openRouterApiKey } = await prisma.aiCheck.findFirstOrThrow();
      expect(openRouterApiKey).not.toContain('SECRET');
      expect(decryptSecret(KEY, 'openRouterApiKey', openRouterApiKey!)).toBe('sk-or-SECRET');
    });

    it.each(['--dangerous', '', 'a b', 'x'.repeat(201)])('rejects the model name "%s"', async (reviewModel) => {
      await check({ reviewAi: 'codex', reviewModel }).expect(400);
    });
  });
});

it('offers no setup if the environment configures everything', async () => {
  vi.unstubAllEnvs();
  app = (await Test.createTestingModule({ imports: [AppModule] }).compile()).createNestApplication();
  configureApp(app);
  await app.init();

  expect((await get('/setup')).body).toMatchObject({ isGuided: false, hasGitHubApp: true, hasOperator: true, hasAi: true });
  await post('/setup/code', { code: '' }).expect(403);
  await post('/setup/github-app/forget').expect(403);
});
