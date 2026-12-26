import 'reflect-metadata';
import { getQueueToken } from '@nestjs/bullmq';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { CONFIG, PrismaService, REVIEW_QUEUE } from '@slopslap/backend';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { loadConfig } from '../src/config/config.js';
import { configureApp } from '../src/configure-app.js';
import { alice, type GitHubProfile, readCookies, signIn } from './sign-in.js';

const bob: GitHubProfile = { id: 102, login: 'bob', email: 'bob@example.com' };
const JOBS = '/operations/queues/api/queues?activeQueue=reviews&status=waiting&page=1&jobsPerPage=10';

let app: INestApplication;
let queue: Queue;

// Alice is an operator. Bob is not.
beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(CONFIG)
    .useValue(loadConfig({ ...process.env, OPERATOR_GITHUB_IDS: String(alice.id) }))
    .compile();
  app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  queue = app.get(getQueueToken(REVIEW_QUEUE), { strict: false });
});

beforeEach(async () => {
  await app.get(PrismaService).user.deleteMany();
  await queue.obliterate({ force: true });
  await queue.add('review', {}, { jobId: 'review-1' });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await queue.obliterate({ force: true });
  await app.close();
});

const get = (path: string, cookies: string) => request(app.getHttpServer()).get(path).set('Cookie', cookies);

describe('ADR 0008: restrict queue monitoring to operators', () => {
  it('shows the queue to an operator', async () => {
    const cookies = readCookies(await signIn(app, alice));

    expect((await get('/operations/queues', cookies)).text).toContain('Slopslap queues');
    expect((await get(JOBS, cookies)).body.queues[0]).toMatchObject({
      name: 'reviews',
      readOnlyMode: true,
      jobs: [{ id: 'review-1', data: {} }],
    });
  });

  it.each(['/operations/queues', JOBS])('hides %s from everyone else', async (path) => {
    expect((await get(path, '')).status).toBe(404);
    expect((await get(path, readCookies(await signIn(app, bob)))).status).toBe(404);
  });

  it.each(['http://localhost:3000', 'http://localhost:3001'])(
    'does not let an operator change the queue from %s',
    async (origin) => {
      const cookies = readCookies(await signIn(app, alice));
      const response = await request(app.getHttpServer())
        .put('/operations/queues/api/queues/reviews/pause')
        .set({ Cookie: cookies, Origin: origin });

      expect(response.status).toBeGreaterThanOrEqual(400);
      expect(await queue.isPaused()).toBe(false);
    },
  );
});
