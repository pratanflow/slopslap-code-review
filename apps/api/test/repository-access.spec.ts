import 'reflect-metadata';
import { Controller, Get, type INestApplication, UseGuards } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DatabaseModule, PrismaService } from '@slopslap/backend';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccessModule } from '../src/access/access.module.js';
import { RepositoryGuard, RequirePermission } from '../src/access/repository.guard.js';
import { AppModule } from '../src/app.module.js';
import { AuthModule } from '../src/auth/auth.module.js';
import { SessionGuard } from '../src/auth/session.guard.js';
import { configureApp } from '../src/configure-app.js';
import { type GitHubState, stubRepositoryAccess } from './fake-github.js';
import { alice, readCookies, signIn } from './sign-in.js';

// No real route needs write access yet, so this one covers the permission comparison.
@Controller('test/:repositoryId')
@UseGuards(SessionGuard, RepositoryGuard)
class WriteController {
  @Get()
  @RequirePermission('write')
  show() {
    return {};
  }
}

let app: INestApplication;
let prisma: PrismaService;
let cookies: string;
let repositoryA: string;
let repositoryB: string;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule, AccessModule, AuthModule, DatabaseModule],
    controllers: [WriteController],
  }).compile();
  app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  prisma = app.get(PrismaService);
});

beforeEach(async () => {
  await prisma.user.deleteMany();
  await prisma.repository.deleteMany();
  const create = (githubId: string) =>
    prisma.repository.create({
      data: { githubId, installationId: '555', owner: 'acme', name: `repo-${githubId}` },
    });
  repositoryA = (await create('1')).id;
  repositoryB = (await create('2')).id;
  cookies = readCookies(await signIn(app, alice));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await app.close();
});

async function getStatus(repositoryId: string, route = 'repositories'): Promise<number> {
  const path = `/${route}/${repositoryId}`;
  return (await request(app.getHttpServer()).get(path).set('Cookie', cookies)).status;
}

describe('FR-AUTH-002: repository access', () => {
  it('returns the repository to a direct collaborator', async () => {
    stubRepositoryAccess({ direct: true });
    const response = await request(app.getHttpServer())
      .get(`/repositories/${repositoryA}`)
      .set('Cookie', cookies);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ id: repositoryA, owner: 'acme', name: 'repo-1' });
  });

  it.each<[string, Partial<GitHubState>]>([
    ['a member of a team with access', { team: true }],
    ['an organization owner', { organizationOwner: true, effective: 'admin' }],
    ['a collaborator on the second page', { direct: true, otherCollaborators: 100 }],
  ])('allows %s', async (_name, state) => {
    stubRepositoryAccess(state);

    expect(await getStatus(repositoryA)).toBe(200);
  });

  it.each<[string, Partial<GitHubState>]>([
    ['public read access or default organization access', { effective: 'read' }],
    ['default organization write access', { effective: 'write' }],
    ['a grant when the App lost access', { direct: true, installed: [] }],
  ])('hides the repository from a user with only %s', async (_name, state) => {
    stubRepositoryAccess(state);

    expect(await getStatus(repositoryA)).toBe(404);
  });

  it('denies the next request after the last grant is revoked, but not before', async () => {
    const github = stubRepositoryAccess({ direct: true, team: true });
    expect(await getStatus(repositoryA)).toBe(200);

    github.direct = false;
    expect(await getStatus(repositoryA)).toBe(200);

    github.team = false;
    expect(await getStatus(repositoryA)).toBe(404);
  });

  it.each<[string, Partial<GitHubState>, number]>([
    ['the App lost access', { installed: [] }, 404],
    ['the App lost a permission', { appPermissions: { metadata: 'read', administration: 'read' } }, 503],
    ['the old login still has a grant but the user was renamed', { login: 'alice-2' }, 404],
    ['GitHub has an outage', { outage: 500 }, 503],
  ])('denies the next request when %s', async (_name, change, status) => {
    const github = stubRepositoryAccess({ direct: true });
    expect(await getStatus(repositoryA)).toBe(200);

    Object.assign(github, change);
    expect(await getStatus(repositoryA)).toBe(status);
  });

  it('gives the same reply for a forbidden repository and a missing one', async () => {
    stubRepositoryAccess({ direct: true, installed: [1] });

    expect(await getStatus(repositoryB)).toBe(404);
    expect(await getStatus('unknown')).toBe(404);
  });

  it('rejects a signed-out visitor', async () => {
    stubRepositoryAccess({ direct: true });

    expect((await request(app.getHttpServer()).get(`/repositories/${repositoryA}`)).status).toBe(401);
  });

  it.each<[string, Partial<GitHubState>]>([
    ['GitHub has an outage', { outage: 500 }],
    ['GitHub limits the request rate', { outage: 403 }],
    ['the App lacks a permission', { appPermissions: { metadata: 'read', administration: 'read' } }],
    ['the login moved to another account', { loginHolderId: 999 }],
  ])('returns no data when %s', async (_name, state) => {
    stubRepositoryAccess({ direct: true, ...state });

    expect(await getStatus(repositoryA)).toBe(503);
  });
});

describe('NFR-SEC-002: permission matrix', () => {
  it('requires write access where a route asks for it', async () => {
    const github = stubRepositoryAccess({ direct: true, effective: 'read' });
    expect(await getStatus(repositoryA, 'test')).toBe(404);

    github.effective = 'write';
    expect(await getStatus(repositoryA, 'test')).toBe(200);
  });
});
