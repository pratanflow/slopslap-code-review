import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config/config.js';
import { PrismaService } from '../src/database/prisma.service.js';

const prisma = new PrismaService(loadConfig(process.env));

const shop = { githubId: '101', installationId: '555', owner: 'acme', name: 'shop' };

describe('Repository table', () => {
  beforeEach(async () => {
    await prisma.repository.deleteMany();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('rejects a second row for the same GitHub repository, even after a rename', async () => {
    await prisma.repository.create({ data: shop });

    await expect(
      prisma.repository.create({ data: { ...shop, name: 'store' } }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('accepts several repositories from one installation', async () => {
    await prisma.repository.createMany({
      data: [shop, { ...shop, githubId: '102', name: 'blog' }],
    });

    expect(await prisma.repository.count({ where: { installationId: '555' } })).toBe(2);
  });

  // A renamed repository frees its old name before Slopslap learns of the change.
  it('accepts a new repository that reuses a stale name', async () => {
    await prisma.repository.create({ data: shop });
    await prisma.repository.create({ data: { ...shop, githubId: '103' } });

    expect(await prisma.repository.count({ where: { owner: 'acme', name: 'shop' } })).toBe(2);
  });
});
