import { type ChildProcess, spawn } from 'node:child_process';
import { type BackendConfig, PrismaService } from '@slopslap/backend';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { installationOf } from './simulated-github.js';
import { type PullRequest, SimulatedServices } from './simulated-services.js';
import { createEvent } from './simulated-users.js';

/**
 * Kills the real worker while it reviews. The ordinary tests check each part of the recovery, and this checks that the
 * built processes recover together. The model is slow, so that something is always in progress.
 */
const SLOWNESS = 3;
const LINES = 500;
/** As many as one worker reviews at once. */
const REVIEWS = 5;
const RECOVERY_LIMIT_MS = 300 * 1000;
const REPOSITORY = 1;

const PORT = process.env.MEASURE_PORT ?? '3100';
const API_URL = `http://localhost:${PORT}`;
// Database 4, so it never touches another queue.
const REDIS_URL = 'redis://localhost:6379/4';
const services = new SimulatedServices({ slowness: SLOWNESS, failureRate: 0 });
const prisma = new PrismaService({ databaseUrl: process.env.DATABASE_URL! } as BackendConfig);
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let environment: NodeJS.ProcessEnv;
let api: ChildProcess;
let worker: ChildProcess;

async function waitUntil(what: string, check: () => Promise<boolean>, timeoutMs: number): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`Waited more than ${timeoutMs / 1000} seconds: ${what}`);
    await wait(250);
  }
}

function start(app: 'api' | 'worker'): ChildProcess {
  const args = ['--import', new URL('redirect.mjs', import.meta.url).href, 'dist/main.js'];
  return spawn(process.execPath, args, {
    cwd: new URL(`../../${app}`, import.meta.url),
    env: environment,
    stdio: ['ignore', 'ignore', 'inherit'],
  });
}

async function stop(child: ChildProcess | undefined, signal: NodeJS.Signals = 'SIGTERM'): Promise<void> {
  if (!child || child.exitCode !== null || child.signalCode) return;
  const ended = new Promise((resolve) => child.once('exit', resolve));
  child.kill(signal);
  await ended;
}

beforeAll(async () => {
  const redis = new Redis(REDIS_URL);
  await redis.flushdb();
  await redis.quit();
  environment = {
    ...process.env,
    ...{ PORT, API_URL, REDIS_URL, SIMULATION_URL: await services.start() },
    SIMULATED_HOSTS: 'github.com,api.github.com,openrouter.ai',
    ...{ REVIEW_MODEL: 'simulated/model', OPENROUTER_API_KEY: 'simulated' },
  };
  await prisma.repository.create({
    data: {
      ...{ id: `repository-${REPOSITORY}`, githubId: String(REPOSITORY), installationId: String(installationOf(REPOSITORY)) },
      ...{ owner: `org-${installationOf(REPOSITORY)}`, name: `repo-${REPOSITORY}` },
    },
  });
  api = start('api');
  worker = start('worker');
  await waitUntil('the API', () => fetch(`${API_URL}/health/ready`).then(({ ok }) => ok, () => false), 30_000);
});

afterAll(async () => {
  await Promise.all([stop(worker), stop(api)]);
  services.stop();
  await prisma.$disconnect();
});

async function deliver(one: PullRequest): Promise<void> {
  const event = createEvent(one, 'opened', process.env.GITHUB_WEBHOOK_SECRET!);
  const { status } = await fetch(`${API_URL}/webhooks/github`, event);
  expect(status).toBe(200);
}

it('NFR-REL-007: reviews continue within 300 seconds after the worker is killed', async () => {
  const pullRequests = Array.from({ length: REVIEWS }, (_, index) => services.open(REPOSITORY, index + 1, LINES));
  await Promise.all(pullRequests.map(deliver));
  const findRunning = () => prisma.review.findMany({ where: { status: 'running' } });
  await waitUntil('running reviews', async () => (await findRunning()).length === REVIEWS, 60_000);

  await stop(worker, 'SIGKILL');
  const killedAt = Date.now();
  const interrupted = await findRunning();
  expect(interrupted.length).toBeGreaterThan(0);
  worker = start('worker');

  await waitUntil('finished reviews', async () => (await prisma.review.count({ where: { finishedAt: null } })) === 0, 6 * 60_000);
  const reviews = await prisma.review.findMany({ include: { trace: true } });
  // Each pull request has one completed review and one summary, and no comment twice.
  expect(reviews.map(({ status }) => status)).toEqual(pullRequests.map(() => 'completed'));
  for (const { summaries, inlineComments } of pullRequests) {
    expect(summaries).toHaveLength(1);
    expect(new Set(inlineComments.map(({ body }) => body)).size).toBe(inlineComments.length);
  }
  const delays = interrupted.map(({ id, attempts }) => {
    const { trace } = reviews.find((review) => review.id === id)!;
    const next = trace.filter(({ operation, attempt }) => operation === 'context' && attempt > attempts);
    return Math.min(...next.map(({ startedAt }) => startedAt.getTime())) - killedAt;
  });
  console.log('Seconds until each interrupted review continued', delays.map((ms) => Math.round(ms / 1000)).join(' '));
  expect(Math.max(...delays)).toBeLessThanOrEqual(RECOVERY_LIMIT_MS);
  expect(services.errors).toEqual([]);
  expect(services.leaks).toEqual([]);
});
