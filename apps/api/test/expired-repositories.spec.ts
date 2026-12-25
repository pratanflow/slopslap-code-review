import 'reflect-metadata';
import type { INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ExpiredRepositories } from '../src/access/expired-repositories.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/database/prisma.service.js';

const HOUR_MS = 60 * 60 * 1000;
const NOW = new Date('2026-06-01T00:00:00.000Z');

let app: INestApplicationContext;
let prisma: PrismaService;

beforeAll(async () => {
  app = await Test.createTestingModule({ imports: [AppModule] }).compile();
  prisma = app.get(PrismaService);
});

beforeEach(async () => {
  await prisma.repository.deleteMany();
});

afterAll(async () => {
  await app.close();
});

/** Save a connected repository. */
async function addConnected(name: string): Promise<void> {
  await prisma.repository.create({ data: { name, githubId: name, installationId: '555', owner: 'acme' } });
}

/** Save a repository that was disconnected this many hours before NOW. */
async function addDisconnected(name: string, hoursAgo: number): Promise<void> {
  await addConnected(name);
  const disconnectedAt = new Date(NOW.getTime() - hoursAgo * HOUR_MS);
  await prisma.repository.update({ where: { githubId: name }, data: { disconnectedAt } });
}

/** Run the deletion as if the current time were NOW. */
async function runDeletion(): Promise<void> {
  await app.get(ExpiredRepositories).deleteExpired(NOW);
}

/** Return the names of the repositories that still exist, in alphabetical order. */
async function remaining(): Promise<string[]> {
  const rows = await prisma.repository.findMany({ orderBy: { name: 'asc' } });
  return rows.map(({ name }) => name);
}

describe('FR-REPO-004: delete expired data', () => {
  it('keeps a connected repository', async () => {
    await addConnected('shop');

    await runDeletion();

    expect(await remaining()).toEqual(['shop']);
  });

  it('keeps a repository at hour 719', async () => {
    await addDisconnected('shop', 719);

    await runDeletion();

    expect(await remaining()).toEqual(['shop']);
  });

  it('deletes a repository at hour 720', async () => {
    await addDisconnected('shop', 720);

    await runDeletion();

    expect(await remaining()).toEqual([]);
  });

  it('deletes only the expired repository', async () => {
    await addConnected('blog');
    await addDisconnected('forum', 100);
    await addDisconnected('shop', 1000);

    await runDeletion();

    expect(await remaining()).toEqual(['blog', 'forum']);
  });
});
