import 'reflect-metadata';
import { createHmac, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { CONFIG, PrismaService } from '@slopslap/backend';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExpiredRepositories } from '../src/access/expired-repositories.js';
import { RepositoryConnections } from '../src/access/repository-connections.js';
import { AppModule } from '../src/app.module.js';
import { loadConfig } from '../src/config/config.js';
import { configureApp } from '../src/configure-app.js';
import { stubRepositoryAccess } from './fake-github.js';
import { alice, type GitHubProfile, readCookies, returnFromGitHub, signIn, startSignIn, WEB_URL } from './sign-in.js';

const bob: GitHubProfile = { id: 102, login: 'bob', email: 'bob@example.com' };
const ADMIN = { direct: true, effective: 'admin' } as const;

let app: INestApplication;
let prisma: PrismaService;
let cookies: string;
let userId: string;
let tests = 0;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(CONFIG)
    .useValue(loadConfig({ ...process.env, OPERATOR_GITHUB_IDS: String(bob.id) }))
    .compile();
  app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  prisma = app.get(PrismaService);
});
beforeEach(async () => {
  await prisma.user.deleteMany();
  await prisma.repository.deleteMany();
  cookies = readCookies(await signIn(app, alice));
  ({ id: userId } = await prisma.user.findFirstOrThrow());
  await prisma.auditEvent.deleteMany();
  // Each test gets the full number of denials for a minute.
  tests++;
  vi.useFakeTimers({ now: Date.now() + tests * 10 * 60_000, toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
afterAll(() => app.close());

const http = () => request(app.getHttpServer());
const post = (path: string, body?: object, origin = WEB_URL) =>
  http().post(path).set('Cookie', cookies).set('Origin', origin).send(body);
const connect = () => post('/repositories', { owner: 'acme', name: 'repo-1' });
const saved = () => prisma.auditEvent.findMany({ orderBy: { occurredAt: 'asc' } });
const nobody = { actorId: null, repositoryId: null };

describe('NFR-SEC-008: record security events', () => {
  it('records who signed in, and that a sign-in failed', async () => {
    await signIn(app, alice);
    expect(await saved()).toMatchObject([
      { action: 'signIn', outcome: 'succeeded', actorId: userId, requestId: expect.any(String) },
    ]);
    const { state, cookies: started } = await startSignIn(app);
    await returnFromGitHub(app, started, { error: 'access_denied', state });
    await returnFromGitHub(app, started, { code: 'MARKER-code', state: 'forged' });
    // The API answers first and records a failed sign-in after that.
    await vi.waitFor(async () =>
      expect((await saved()).slice(1)).toMatchObject([
        { action: 'signIn', outcome: 'denied', ...nobody },
        { action: 'signIn', outcome: 'denied', ...nobody },
      ]),
    );
  });

  it('records changes of a connection once, with the request in the log', async () => {
    stubRepositoryAccess(ADMIN);
    const response = await connect();
    const repositoryId = response.body.id;
    await post(`/repositories/${repositoryId}/disconnect`).expect(204);
    await prisma.repository.updateMany({ data: { disconnectedAt: new Date(Date.now() - 720 * 3_600_000) } });
    await app.get(ExpiredRepositories).deleteExpired(new Date());
    expect(await saved()).toMatchObject([
      { action: 'connect', outcome: 'succeeded', actorId: userId, repositoryId, requestId: response.headers['x-request-id'] },
      { action: 'disconnect', outcome: 'succeeded', actorId: userId, repositoryId },
      { action: 'delete', outcome: 'succeeded', actorId: null, repositoryId, requestId: null },
    ]);
  });

  it('records a repeated disconnection only once', async () => {
    stubRepositoryAccess(ADMIN);
    const { id } = (await connect()).body;
    await prisma.auditEvent.deleteMany();
    const connections = app.get(RepositoryConnections, { strict: false });
    await connections.disconnect(userId, id);
    await connections.disconnect(userId, id);
    expect(await saved()).toHaveLength(1);
  });

  it('records that GitHub reported a removal', async () => {
    const github = stubRepositoryAccess(ADMIN);
    const { id } = (await connect()).body;
    await prisma.auditEvent.deleteMany();
    github.installed = [];
    const body = JSON.stringify({ action: 'deleted', installation: { id: 555 } });
    const signature = createHmac('sha256', process.env.GITHUB_WEBHOOK_SECRET!).update(body).digest('hex');
    const deliver = () =>
      http()
        .post('/webhooks/github')
        .set({ 'Content-Type': 'application/json', 'X-GitHub-Delivery': randomUUID(), 'X-GitHub-Event': 'installation' })
        .set('X-Hub-Signature-256', `sha256=${signature}`)
        .send(body)
        .expect(200);
    await deliver();
    await deliver();
    expect(await saved()).toMatchObject([{ action: 'disconnect', outcome: 'succeeded', actorId: null, repositoryId: id }]);
  });

  it('records refused access, but never an ID that the client made up', async () => {
    const github = stubRepositoryAccess(ADMIN);
    const { id } = (await connect()).body;
    await prisma.auditEvent.deleteMany();
    github.effective = 'read';
    await post(`/repositories/${id}/disconnect`).expect(404);
    await http().get('/repositories/MARKER').set('Cookie', cookies).expect(404);
    await connect().expect(404);
    expect(await saved()).toMatchObject([
      { action: 'access', outcome: 'denied', actorId: userId, repositoryId: id },
      { action: 'access', outcome: 'denied', actorId: userId, repositoryId: null },
      { action: 'connect', outcome: 'denied', actorId: userId, repositoryId: null },
    ]);
    expect(JSON.stringify(await saved())).not.toContain('MARKER');
  });

  it('records requests without a session, a valid origin, or a valid signature', async () => {
    await http().get('/repositories').expect(401);
    await post('/repositories', {}, 'https://evil.example').expect(403);
    await http().post('/webhooks/github').send('{}').expect(401);
    // The dashboard asks this to find out whether somebody is signed in.
    await http().get('/me').expect(401);
    await vi.waitFor(async () => expect(await saved()).toHaveLength(3));
    expect((await saved()).map(({ action, outcome }) => `${action} ${outcome}`).sort()).toEqual([
      'access denied',
      'access denied',
      'deliver denied',
    ]);
  });

  it('limits what somebody can fill the database with, but not for longer than a minute', async () => {
    await Promise.all(Array.from({ length: 120 }, () => http().get('/repositories')));
    expect(await prisma.auditEvent.count()).toBe(100);
    vi.setSystemTime(Date.now() + 60_000);
    await http().get('/repositories');
    expect(await prisma.auditEvent.count()).toBe(101);
  });

  it('still answers if the event cannot be saved', async () => {
    vi.spyOn(prisma.auditEvent, 'create').mockRejectedValueOnce(new Error('No connection.') as never);
    await http().get('/repositories').expect(401);
  });
});

describe('FR-DASH-004: security events are only for operators', () => {
  it('refuses others and records the attempt', async () => {
    await http().get('/operations/audit').set('Cookie', cookies).expect(404);
    await http().get('/operations/audit').expect(404);
    expect(await saved()).toMatchObject([
      { action: 'operate', outcome: 'denied', actorId: userId },
      { action: 'operate', outcome: 'denied', actorId: null },
    ]);
  });

  it('lists all events in pages, the latest first', async () => {
    const operator = readCookies(await signIn(app, bob));
    await prisma.auditEvent.deleteMany();
    const now = Date.now();
    await prisma.auditEvent.createMany({
      data: Array.from({ length: 120 }, (_, index) => ({
        ...{ id: `e${index}`, action: 'signIn' as const, outcome: 'succeeded' as const },
        // Some happened at the same time.
        occurredAt: new Date(now - Math.floor(index / 3) * 1000),
      })),
    });
    const list = async (query = '') => (await http().get(`/operations/audit${query}`).set('Cookie', operator)).body;
    const pages = [await list()];
    while (pages.at(-1).hasMore) pages.push(await list(`?after=${pages.at(-1).events.at(-1).id}`));
    expect(pages.map(({ events }) => events.length)).toEqual([50, 50, 20]);
    const all = pages.flatMap(({ events }) => events);
    expect(new Set(all.map(({ id }) => id)).size).toBe(120);
    const times = all.map(({ occurredAt }) => Date.parse(occurredAt));
    expect(times).toEqual(times.toSorted((a, b) => b - a));
    expect(await list('?after=unknown')).toEqual({ events: [], hasMore: false });
  });
});
