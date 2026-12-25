import 'reflect-metadata';
import { createHmac, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { GitHubApp } from '../src/github/github-app.js';
import { stubRepositoryAccess } from './fake-github.js';

const INSTALLATION = 555;

let app: INestApplication;
let prisma: PrismaService;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  prisma = app.get(PrismaService);
});

// Repositories 1 and 2 are connected.
beforeEach(async () => {
  await prisma.webhookDelivery.deleteMany();
  await prisma.repository.deleteMany();
  await prisma.repository.createMany({
    data: ['1', '2'].map((githubId) => ({
      githubId,
      installationId: String(INSTALLATION),
      owner: 'acme',
      name: `repo-${githubId}`,
    })),
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await app.close();
});

function deliver(event: string, payload: object, id: string = randomUUID()): request.Test {
  const body = JSON.stringify({ installation: { id: INSTALLATION }, ...payload });
  const signature = createHmac('sha256', process.env.GITHUB_WEBHOOK_SECRET!).update(body).digest('hex');
  return request(app.getHttpServer())
    .post('/webhooks/github')
    .set({
      'Content-Type': 'application/json',
      'X-GitHub-Delivery': id,
      'X-GitHub-Event': event,
      'X-Hub-Signature-256': `sha256=${signature}`,
    })
    .send(body);
}

/** Report that the App was removed from one repository. */
function reportRemoval(githubId: number, id?: string): request.Test {
  return deliver('installation_repositories', { action: 'removed', repositories_removed: [{ id: githubId }] }, id);
}

function reportUninstall(): request.Test {
  return deliver('installation', { action: 'deleted' });
}

/** Return the GitHub IDs of the repositories that are still connected. */
async function connected(): Promise<string[]> {
  const rows = await prisma.repository.findMany({
    where: { disconnectedAt: null },
    orderBy: { githubId: 'asc' },
  });
  return rows.map(({ githubId }) => githubId);
}

describe('ADR 0009: the App is removed on GitHub', () => {
  it('disconnects only the removed repository', async () => {
    stubRepositoryAccess({ installed: [2] });

    expect((await reportRemoval(1)).status).toBe(200);
    expect(await connected()).toEqual(['2']);
  });

  it('disconnects every repository when the App is uninstalled', async () => {
    stubRepositoryAccess({ installed: [] });

    expect((await reportUninstall()).status).toBe(200);
    expect(await connected()).toEqual([]);
  });

  it('ignores an old removal of a repository that the App can use again', async () => {
    stubRepositoryAccess({ installed: [1, 2] });

    expect((await reportRemoval(1)).status).toBe(200);
    expect(await connected()).toEqual(['1', '2']);
    expect(await prisma.webhookDelivery.count()).toBe(1);
  });

  it('changes nothing while GitHub cannot confirm, then applies the same delivery later', async () => {
    const github = stubRepositoryAccess({ installed: [2], outage: 500 });
    expect((await reportRemoval(1, 'delivery-1')).status).toBe(503);
    expect(await connected()).toEqual(['1', '2']);
    expect(await prisma.webhookDelivery.count()).toBe(0);

    github.outage = undefined;
    expect((await reportRemoval(1, 'delivery-1')).body).toEqual({ status: 'accepted' });
    expect(await connected()).toEqual(['2']);
  });

  it('does not treat a suspended installation as removed', async () => {
    // GitHub refuses to create a token for a suspended installation.
    stubRepositoryAccess({ outage: 403 });

    expect((await deliver('installation', { action: 'suspend' })).status).toBe(200);
    expect((await reportRemoval(1)).status).toBe(503);
    expect(await connected()).toEqual(['1', '2']);
  });

  it('ignores the uninstall of an earlier installation', async () => {
    stubRepositoryAccess({ installed: [] });
    await prisma.repository.updateMany({ where: { githubId: '1' }, data: { installationId: '777' } });

    await reportUninstall();
    expect(await connected()).toEqual(['1']);
  });

  it('keeps the original deadline when another removal arrives', async () => {
    stubRepositoryAccess({ installed: [] });
    const disconnectedAt = new Date('2026-01-01T00:00:00.000Z');
    await prisma.repository.updateMany({ where: { githubId: '1' }, data: { disconnectedAt } });

    await reportRemoval(1);
    await reportUninstall();
    expect(await prisma.repository.findUnique({ where: { githubId: '1' } })).toMatchObject({ disconnectedAt });
  });

  it('applies a removal once when copies of the delivery arrive together or later', async () => {
    stubRepositoryAccess({ installed: [2] });
    const find = () => prisma.repository.findUniqueOrThrow({ where: { githubId: '1' } });

    const copies = await Promise.all([reportRemoval(1, 'delivery-1'), reportRemoval(1, 'delivery-1')]);
    const afterFirst = await find();
    const late = await reportRemoval(1, 'delivery-1');

    expect(copies.map(({ body }) => body.status).sort()).toEqual(['accepted', 'duplicate']);
    expect(late.body).toEqual({ status: 'duplicate' });
    expect(afterFirst.disconnectedAt).not.toBeNull();
    expect(await find()).toEqual(afterFirst);
  });

  it('keeps a repository that is reconnected during the check', async () => {
    vi.spyOn(app.get(GitHubApp), 'checkAccess').mockImplementation(async () => {
      const updatedAt = new Date(Date.now() + 1000);
      await prisma.repository.updateMany({ where: { githubId: '1' }, data: { updatedAt } });
      return 'lost';
    });

    await reportRemoval(1);
    expect(await connected()).toEqual(['1', '2']);
  });

  it.each([
    ['installation', { action: 'created' }],
    ['installation_repositories', { action: 'added', repositories_added: [{ id: 1 }] }],
    ['pull_request', { action: 'deleted' }],
  ])('leaves connections alone for %s %j', async (event, payload) => {
    stubRepositoryAccess({ installed: [] });

    expect((await deliver(event, payload)).status).toBe(200);
    expect(await connected()).toEqual(['1', '2']);
  });
});
