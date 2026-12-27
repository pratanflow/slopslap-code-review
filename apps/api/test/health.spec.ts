import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '@slopslap/backend';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';

// Boots the real module graph, so a broken provider or missing
// decorator metadata fails here instead of at process start.
describe('GET /health', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('reports that the process is alive', async () => {
    const response = await request(app.getHttpServer()).get('/health');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok' });
  });
});

describe('NFR-REL-004: GET /health/ready', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
  });
  // Move on, so that the next test gets a new answer.
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useFakeTimers({ now: Date.now() + 10_000, toFake: ['Date'] });
  });
  afterAll(async () => {
    vi.useRealTimers();
    await app.close();
  });
  const check = () => request(app.getHttpServer()).get('/health/ready');

  it('tries both and leaves nothing behind', async () => {
    const count = () => Promise.all([prisma.repository.count(), prisma.review.count(), prisma.outboxEntry.count()]);
    const before = await count();
    const transaction = vi.spyOn(prisma, '$transaction');
    await check().expect(200, { dashboard: true, reviews: true });
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(await count()).toEqual(before);
  });

  it('tells which one fails', async () => {
    vi.spyOn(prisma, '$transaction').mockRejectedValue(new Error('The disk is full.'));
    await check().expect(503, { dashboard: true, reviews: false });
  });

  it('tells that the dashboard fails', async () => {
    vi.spyOn(prisma.session, 'findFirst').mockRejectedValue(new Error('No connection.') as never);
    await check().expect(503, { dashboard: false, reviews: true });
  });

  it('asks the database at most every 10 seconds', async () => {
    const transaction = vi.spyOn(prisma, '$transaction');
    await Promise.all([check(), check()]);
    await check();
    expect(transaction).toHaveBeenCalledTimes(1);
  });
});
