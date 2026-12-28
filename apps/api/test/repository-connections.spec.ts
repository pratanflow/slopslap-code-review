import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '@slopslap/backend';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';
import { type GitHubState, stubRepositoryAccess } from './fake-github.js';
import { alice, readCookies, signIn, WEB_URL } from './sign-in.js';

const HOUR_MS = 60 * 60 * 1000;
const ADMIN: Partial<GitHubState> = { direct: true, effective: 'admin', installed: [1, 2] };

let app: INestApplication;
let prisma: PrismaService;
let cookies: string;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  prisma = app.get(PrismaService);
});

beforeEach(async () => {
  await prisma.user.deleteMany();
  await prisma.repository.deleteMany();
  cookies = readCookies(await signIn(app, alice));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await app.close();
});

function post(path: string, body?: object, origin = WEB_URL): request.Test {
  return request(app.getHttpServer()).post(path).set('Cookie', cookies).set('Origin', origin).send(body);
}

function connect(name = 'repo-1'): request.Test {
  return post('/repositories', { owner: 'acme', name });
}

function disconnect(id: string): request.Test {
  return post(`/repositories/${id}/disconnect`);
}

function show(id: string): request.Test {
  return request(app.getHttpServer()).get(`/repositories/${id}`).set('Cookie', cookies);
}

/** Pretend that the repository was disconnected this many hours ago. */
async function setDisconnected(id: string, hoursAgo: number): Promise<void> {
  const disconnectedAt = new Date(Date.now() - hoursAgo * HOUR_MS);
  await prisma.repository.update({ where: { id }, data: { disconnectedAt } });
}

describe('FR-REPO-001: connect a repository', () => {
  it('connects only the selected repository', async () => {
    stubRepositoryAccess(ADMIN);
    const response = await connect();

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ id: expect.any(String), owner: 'acme', name: 'repo-1' });
    expect(await prisma.repository.findMany()).toMatchObject([
      { githubId: '1', installationId: '555', disconnectedAt: null },
    ]);
  });

  it('keeps one connection when the request is repeated or sent twice at once', async () => {
    stubRepositoryAccess(ADMIN);
    const responses = [...(await Promise.all([connect(), connect()])), await connect()];

    expect(responses.map(({ status }) => status)).toEqual([200, 200, 200]);
    expect(new Set(responses.map(({ body }) => body.id)).size).toBe(1);
    expect(await prisma.repository.count()).toBe(1);
  });

  it.each<[string, Partial<GitHubState>, number]>([
    ['a user with write access', { effective: 'write' }, 404],
    ['default organization admin access', { direct: false }, 404],
    ['a repository without the App', { installed: [] }, 404],
    ['a GitHub outage', { outage: 500 }, 503],
  ])('rejects %s', async (_name, state, status) => {
    stubRepositoryAccess({ ...ADMIN, ...state });

    expect((await connect()).status).toBe(status);
    expect(await prisma.repository.count()).toBe(0);
  });

  it.each([
    [{ contents: 'read', pull_requests: 'read' }, 'pull_requests (write)'],
    [{ pull_requests: 'write' }, 'contents (read)'],
  ])('names the missing App permission to an administrator (%j)', async (granted, missing) => {
    stubRepositoryAccess({
      ...ADMIN,
      appPermissions: { administration: 'read', members: 'read', ...granted },
    });
    const response = await connect();

    expect(response.status).toBe(409);
    expect(response.body.message).toContain(missing);
    expect(await prisma.repository.count()).toBe(0);
  });

  it.each([
    undefined,
    {},
    { owner: 'acme' },
    { owner: 'acme', name: '..' },
    { owner: 'acme', name: 'repo-1/installation' },
    { owner: ['acme'], name: 'repo-1' },
  ])('rejects an invalid name (%j)', async (body) => {
    stubRepositoryAccess(ADMIN);

    expect((await post('/repositories', body)).status).toBe(400);
  });
});

describe('FR-REPO-002: list repositories', () => {
  const list = () => request(app.getHttpServer()).get('/repositories').set('Cookie', cookies);

  it('shows the permitted repositories and reveals nothing about the others', async () => {
    const github = stubRepositoryAccess(ADMIN);
    const { id } = (await connect('repo-1')).body;
    const hidden = (await connect('repo-2')).body;

    github.withoutGrant = [2];
    const response = await list();
    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body).toEqual({
      repositories: [{ id, owner: 'acme', name: 'repo-1', permission: 'admin' }],
      incomplete: false,
    });
    expect(response.text).not.toContain(hidden.id);
  });

  it('returns an empty list when nothing is connected, and leaves out disconnected repositories', async () => {
    stubRepositoryAccess(ADMIN);
    expect((await list()).body).toEqual({ repositories: [], incomplete: false });

    await disconnect((await connect()).body.id);
    expect((await list()).body).toEqual({ repositories: [], incomplete: false });
  });

  it('leaves out a repository that GitHub cannot confirm, and says that the list is incomplete', async () => {
    const github = stubRepositoryAccess(ADMIN);
    await connect('repo-1');
    const { id } = (await connect('repo-2')).body;

    github.failing = [1];
    const { body, text } = await list();
    expect(body).toMatchObject({ repositories: [{ id }], incomplete: true });
    expect(text).not.toContain('repo-1');
  });

  it('checks every repository of a long list', async () => {
    const ids = Array.from({ length: 23 }, (_, index) => index + 1);
    stubRepositoryAccess({ ...ADMIN, installed: ids });
    await prisma.repository.createMany({
      data: ids.map((id) => ({ githubId: String(id), installationId: '555', owner: 'acme', name: `repo-${id}` })),
    });

    expect((await list()).body.repositories).toHaveLength(23);
  });

  it('asks GitHub only about repositories that the user can see there', async () => {
    const github = stubRepositoryAccess(ADMIN);
    await connect('repo-1');
    await connect('repo-2');
    github.invisible = [2];
    const answer = fetch;
    const paths: string[] = [];
    vi.stubGlobal('fetch', (input: string, init: RequestInit) => {
      paths.push(`${new URL(input).pathname} ${init.body ?? ''}`);
      return answer(input, init);
    });

    expect((await list()).body).toMatchObject({ repositories: [{ name: 'repo-1' }], incomplete: false });
    expect(paths.join('\n')).not.toMatch(/repo-2|repositories\/2|\[2\]/);
  });

  it('notices new and lost access in the next list', async () => {
    const github = stubRepositoryAccess(ADMIN);
    await connect('repo-1');
    await connect('repo-2');
    const names = async () => (await list()).body.repositories.map(({ name }: { name: string }) => name);

    github.invisible = [2];
    expect(await names()).toEqual(['repo-1']);
    github.invisible = [1];
    expect(await names()).toEqual(['repo-2']);
    github.invisible = [];
    github.withoutGrant = [2];
    expect(await names()).toEqual(['repo-1']);
  });

  it('says that the list is incomplete during an outage or a suspension', async () => {
    const github = stubRepositoryAccess(ADMIN);
    await connect('repo-1');

    github.suspended = true;
    expect((await list()).body).toEqual({ repositories: [], incomplete: true });
    github.suspended = false;
    github.outage = 500;
    expect((await list()).body).toEqual({ repositories: [], incomplete: true });
  });

  it('denies a repository whose access was revoked after listing', async () => {
    const github = stubRepositoryAccess(ADMIN);
    const { id } = (await connect()).body;
    expect((await list()).body.repositories).toHaveLength(1);

    github.direct = false;
    expect((await show(id)).status).toBe(404);
  });

  it('requires a session', async () => {
    expect((await request(app.getHttpServer()).get('/repositories')).status).toBe(401);
  });
});

describe('FR-REPO-001: choose a repository to connect', () => {
  const available = () => request(app.getHttpServer()).get('/repositories/available').set('Cookie', cookies);

  it('lists only the repositories that the user administers', async () => {
    stubRepositoryAccess({ installed: [2, 1, 3], administered: [2, 1] });
    const response = await available();

    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body).toEqual({
      repositories: [
        { owner: 'acme', name: 'repo-1' },
        { owner: 'acme', name: 'repo-2' },
      ],
    });
  });

  it('reads every page', async () => {
    const ids = Array.from({ length: 101 }, (_, index) => index + 1);
    stubRepositoryAccess({ installed: ids, administered: ids });

    expect((await available()).body.repositories).toHaveLength(101);
  });

  it('skips a suspended installation', async () => {
    stubRepositoryAccess({ administered: [1], suspended: true });

    expect((await available()).body).toEqual({ repositories: [] });
  });

  it('renews an expired GitHub token', async () => {
    stubRepositoryAccess({ administered: [1] });
    await prisma.account.updateMany({ data: { accessTokenExpiresAt: new Date(0) } });

    expect((await available()).body.repositories).toHaveLength(1);
    const { accessTokenExpiresAt } = await prisma.account.findFirstOrThrow();
    expect(accessTokenExpiresAt!.getTime()).toBeGreaterThan(Date.now());
  });

  it('returns 503 during an outage and 401 without a session', async () => {
    stubRepositoryAccess({ outage: 500 });

    expect((await available()).status).toBe(503);
    expect((await request(app.getHttpServer()).get('/repositories/available')).status).toBe(401);
  });
});

describe('FR-REPO-003: disconnect a repository', () => {
  it('stops access at once and leaves other repositories connected', async () => {
    stubRepositoryAccess(ADMIN);
    const a = (await connect('repo-1')).body.id;
    const b = (await connect('repo-2')).body.id;

    expect((await disconnect(a)).status).toBe(204);
    expect((await show(a)).status).toBe(404);
    expect((await show(b)).status).toBe(200);
  });

  it('keeps the connection when the user is not an administrator', async () => {
    const github = stubRepositoryAccess(ADMIN);
    const { id } = (await connect()).body;

    github.effective = 'write';
    expect((await disconnect(id)).status).toBe(404);
    expect((await show(id)).status).toBe(200);
  });

  it('rejects a forged request from another site', async () => {
    stubRepositoryAccess(ADMIN);
    const { id } = (await connect()).body;

    const forged = await post(`/repositories/${id}/disconnect`, undefined, 'https://evil.example');
    expect(forged.status).toBe(403);
    expect((await show(id)).status).toBe(200);
  });
});

describe('FR-REPO-004: recover a disconnected repository', () => {
  it('restores the same records at hour 719', async () => {
    stubRepositoryAccess(ADMIN);
    const { id } = (await connect()).body;
    await prisma.repositoryCheck.create({ data: { repositoryId: id, dueAt: new Date(), hasBaseline: true } });
    // Connecting twice changes nothing.
    await connect();
    expect(await prisma.repositoryCheck.count()).toBe(1);
    await setDisconnected(id, 719);

    expect((await connect()).body.id).toBe(id);
    expect((await show(id)).status).toBe(200);
    // What was opened meanwhile must not start reviews by itself.
    expect(await prisma.repositoryCheck.count()).toBe(0);
  });

  it('starts without the previous records at hour 720', async () => {
    stubRepositoryAccess(ADMIN);
    const { id } = (await connect()).body;
    await setDisconnected(id, 720);

    const reconnected = (await connect()).body.id;
    expect(reconnected).not.toBe(id);
    expect(await prisma.repository.count()).toBe(1);
  });

  it('keeps the original deadline after a repeated disconnect or a failed reconnection', async () => {
    const github = stubRepositoryAccess(ADMIN);
    const { id } = (await connect()).body;
    await setDisconnected(id, 100);
    const { disconnectedAt } = await prisma.repository.findUniqueOrThrow({ where: { id } });

    await disconnect(id);
    github.effective = 'write';
    await connect();

    expect(await prisma.repository.findUniqueOrThrow({ where: { id } })).toMatchObject({ disconnectedAt });
  });
});
