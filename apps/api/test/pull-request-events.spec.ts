import 'reflect-metadata';
import { createHmac, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService, RepositoryClient } from '@slopslap/backend';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';
import { stubRepositoryAccess } from './fake-github.js';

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
      installationId: '555',
      owner: 'acme',
      name: `repo-${githubId}`,
    })),
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await app.close();
});

/** Send a signed pull request event, by default about pull request 7 of repository 1. */
async function deliver(action: string, { repository = 1, number = 7, id = randomUUID() as string } = {}) {
  const body = JSON.stringify({ action, number, repository: { id: repository } });
  const signature = createHmac('sha256', process.env.GITHUB_WEBHOOK_SECRET!).update(body).digest('hex');
  return request(app.getHttpServer())
    .post('/webhooks/github')
    .set({
      'Content-Type': 'application/json',
      'X-GitHub-Delivery': id,
      'X-GitHub-Event': 'pull_request',
      'X-Hub-Signature-256': `sha256=${signature}`,
    })
    .send(body);
}

async function scheduled(number = 7, githubId = '1') {
  const found = await prisma.pullRequest.findFirst({ where: { number, repository: { githubId } } });
  return found && { sha: found.scheduledSha, dueAt: found.reviewDueAt };
}

const START = Date.UTC(2027, 0, 1, 10);
const second = (count: number) => new Date(START + count * 1000);
/** Set the clock without stopping the timers that the server and database use. */
const setClock = (count: number) => vi.useFakeTimers({ now: second(count), toFake: ['Date'] });

describe('FR-PR-001: start a review when a pull request becomes ready', () => {
  it('schedules an opened pull request at once, and only once', async () => {
    stubRepositoryAccess({ pullRequests: { '1/7': { head: 'a' } } });
    setClock(0);
    expect((await deliver('opened')).body).toEqual({ status: 'accepted' });
    setClock(30);
    await deliver('opened');

    expect(await scheduled()).toEqual({ sha: 'a', dueAt: second(0) });
  });

  it('waits for a draft to become ready, then uses its latest commit', async () => {
    const github = stubRepositoryAccess({ pullRequests: { '1/7': { head: 'a', draft: true } } });
    setClock(0);
    await deliver('opened');
    for (const head of ['b', 'c', 'd']) {
      github.pullRequests['1/7'] = { head, draft: true };
      await deliver('synchronize');
    }
    expect(await scheduled()).toEqual({ sha: null, dueAt: null });

    github.pullRequests['1/7'] = { head: 'd' };
    setClock(100);
    await deliver('ready_for_review');
    expect(await scheduled()).toEqual({ sha: 'd', dueAt: second(100) });
  });

  it('does not schedule a reviewed revision again when the pull request is reopened', async () => {
    const github = stubRepositoryAccess({ pullRequests: { '1/7': { head: 'a' } } });
    await deliver('opened');
    // The review has started.
    await prisma.pullRequest.updateMany({ data: { reviewDueAt: null } });

    github.pullRequests['1/7'] = { head: 'a', state: 'closed' };
    await deliver('closed');
    github.pullRequests['1/7'] = { head: 'a' };
    await deliver('reopened');
    expect(await scheduled()).toEqual({ sha: 'a', dueAt: null });
  });
});

describe('FR-PR-002: combine consecutive pushes', () => {
  it('is due once at second 115 for pushes at seconds 0, 20, and 55 and a duplicate at 90', async () => {
    const github = stubRepositoryAccess();
    for (const [count, head] of [[0, 'a'], [20, 'b'], [55, 'c'], [90, 'c']] as const) {
      github.pullRequests['1/7'] = { head };
      setClock(count);
      await deliver('synchronize');
    }

    expect(await scheduled()).toEqual({ sha: 'c', dueAt: second(115) });
  });

  it('keeps separate deadlines for other pull requests and repositories', async () => {
    stubRepositoryAccess({
      installed: [1, 2],
      pullRequests: { '1/7': { head: 'a' }, '1/8': { head: 'b' }, '2/7': { head: 'c' } },
    });
    setClock(0);
    await deliver('synchronize');
    setClock(30);
    await deliver('synchronize', { number: 8 });
    await deliver('synchronize', { repository: 2 });

    expect(await scheduled()).toEqual({ sha: 'a', dueAt: second(60) });
    expect(await scheduled(8)).toEqual({ sha: 'b', dueAt: second(90) });
    expect(await scheduled(7, '2')).toEqual({ sha: 'c', dueAt: second(90) });
  });

  it('keeps the newest revision when an older event finishes last', async () => {
    const github = stubRepositoryAccess({ pullRequests: { '1/7': { head: 'a' } } });
    const get = RepositoryClient.prototype.get;
    // GitHub answers "a". Before that answer is saved, a push of "b" arrives and is saved.
    vi.spyOn(RepositoryClient.prototype, 'get').mockImplementationOnce(async function (
      this: RepositoryClient,
      path: string,
    ) {
      const answer = await get.call(this, path);
      github.pullRequests['1/7'] = { head: 'b' };
      await deliver('synchronize');
      return answer;
    });

    expect((await deliver('synchronize')).status).toBe(200);
    expect((await scheduled())?.sha).toBe('b');
  });
});

describe('FR-PR-003: cancel a waiting review', () => {
  it.each([
    ['closed', { head: 'a', state: 'closed' as const }],
    ['converted_to_draft', { head: 'a', draft: true }],
  ])('cancels after "%s" and can schedule the same revision again', async (action, changed) => {
    const github = stubRepositoryAccess({ pullRequests: { '1/7': { head: 'a' } } });
    await deliver('synchronize');
    github.pullRequests['1/7'] = changed;
    await deliver(action);
    expect(await scheduled()).toEqual({ sha: null, dueAt: null });

    github.pullRequests['1/7'] = { head: 'a' };
    await deliver('ready_for_review');
    expect((await scheduled())?.sha).toBe('a');
  });
});

describe('pull request events that change nothing', () => {
  it('ignores a repository that is unknown or disconnected', async () => {
    stubRepositoryAccess({ pullRequests: { '1/7': { head: 'a' }, '9/7': { head: 'a' } } });
    await prisma.repository.updateMany({ where: { githubId: '1' }, data: { disconnectedAt: new Date() } });

    expect((await deliver('opened')).status).toBe(200);
    expect((await deliver('opened', { repository: 9 })).status).toBe(200);
    expect(await prisma.pullRequest.count()).toBe(0);
  });

  it('ignores actions that do not affect a review', async () => {
    stubRepositoryAccess({ pullRequests: { '1/7': { head: 'a' } } });
    await deliver('labeled');

    expect(await prisma.pullRequest.count()).toBe(0);
  });

  it('is not recorded during an outage, so the same delivery works later', async () => {
    const github = stubRepositoryAccess({ outage: 500, pullRequests: { '1/7': { head: 'a' } } });
    const id = randomUUID();
    expect((await deliver('opened', { id })).status).toBe(503);

    github.outage = undefined;
    expect((await deliver('opened', { id })).body).toEqual({ status: 'accepted' });
    expect((await scheduled())?.sha).toBe('a');
  });
});

describe('FR-PR-003: an event cancels reviews that it makes obsolete', () => {
  /** Accept a review of revision "a" of pull request 7. */
  async function startReview(github: ReturnType<typeof stubRepositoryAccess>): Promise<void> {
    github.pullRequests['1/7'] = { head: 'a' };
    await deliver('opened');
    const { id } = await prisma.pullRequest.update({
      where: { id: (await prisma.pullRequest.findFirstOrThrow()).id },
      data: { reviewDueAt: null },
    });
    await prisma.review.create({ data: { pullRequestId: id, headSha: 'a', status: 'running', attempts: 1 } });
  }
  const statuses = async () => (await prisma.review.findMany()).map(({ status }) => status);

  it('cancels the running review when a newer revision is pushed', async () => {
    const github = stubRepositoryAccess();
    await startReview(github);
    github.pullRequests['1/7'] = { head: 'b' };
    await deliver('synchronize');

    expect(await statuses()).toEqual(['cancelled']);
    expect((await scheduled())?.sha).toBe('b');
  });

  it('keeps the running review when the push event is a duplicate', async () => {
    const github = stubRepositoryAccess();
    await startReview(github);
    await deliver('synchronize');

    expect(await statuses()).toEqual(['running']);
  });

  it('cancels the running review on close, and reviews the same revision after reopening', async () => {
    const github = stubRepositoryAccess();
    await startReview(github);
    github.pullRequests['1/7'] = { head: 'a', state: 'closed' };
    await deliver('closed');
    expect(await statuses()).toEqual(['cancelled']);

    github.pullRequests['1/7'] = { head: 'a' };
    await deliver('reopened');
    expect(await scheduled()).toMatchObject({ sha: 'a', dueAt: expect.any(Date) });
  });
});
