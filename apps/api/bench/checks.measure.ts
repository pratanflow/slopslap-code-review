import { type ChildProcess, spawn } from 'node:child_process';
import { type BackendConfig, PrismaService } from '@slopslap/backend';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { installationOf, REPOSITORIES } from './simulated-github.js';
import { type PullRequest, SimulatedServices } from './simulated-services.js';

/** Enough to see the slowest cases, and spread over more than one round of checks. */
const PULL_REQUESTS = 40;
const ARRIVAL_MS = 70 * 1000;

const PORT = process.env.MEASURE_PORT ?? '3100';
const services = new SimulatedServices({ failureRate: 0 });
const prisma = new PrismaService({ databaseUrl: process.env.DATABASE_URL! } as BackendConfig);
const processes: ChildProcess[] = [];
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitUntil(isDone: () => Promise<boolean>, timeoutMs: number): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!(await isDone())) {
    if (Date.now() > end) throw new Error(`This took more than ${timeoutMs / 1000} seconds.`);
    await wait(250);
  }
}

beforeAll(async () => {
  const env = {
    ...process.env,
    ...{ PORT, API_URL: `http://localhost:${PORT}`, SIMULATION_URL: await services.start() },
    SIMULATED_HOSTS: 'github.com,api.github.com,openrouter.ai',
    // Database 5, so a measurement never touches another queue.
    REDIS_URL: 'redis://localhost:6379/5',
    ...{ REVIEW_MODEL: 'simulated/model', OPENROUTER_API_KEY: 'simulated' },
    // GitHub cannot reach this machine.
    GITHUB_WEBHOOK_SECRET: '',
  };
  await prisma.repository.createMany({
    data: Array.from({ length: REPOSITORIES }, (_, index) => index + 1).map((id) => ({
      ...{ id: `repository-${id}`, githubId: String(id), installationId: String(installationOf(id)) },
      ...{ owner: `org-${installationOf(id)}`, name: `repo-${id}` },
    })),
  });
  for (const app of ['api', 'worker']) {
    const args = ['--import', new URL('redirect.mjs', import.meta.url).href, 'dist/main.js'];
    processes.push(spawn(process.execPath, args, { cwd: new URL(`../../${app}`, import.meta.url), env, stdio: 'ignore' }));
  }
  await waitUntil(async () => (await prisma.repositoryCheck.count({ where: { hasBaseline: true } })) === REPOSITORIES, 90_000);
});

afterAll(async () => {
  await Promise.all(
    processes.map((one) => {
      const ended = new Promise((resolve) => one.once('exit', resolve));
      one.kill();
      return ended;
    }),
  );
  services.stop();
  await prisma.$disconnect();
});

it('NFR-PERF-006: notices and reviews new pull requests without webhooks', async () => {
  const before = { requests: services.gitHubRequests, at: Date.now() };
  const opened: { pullRequest: PullRequest; at: number }[] = [];
  for (let number = 1; number <= PULL_REQUESTS; number++) {
    const repository = 1 + Math.floor(Math.random() * REPOSITORIES);
    opened.push({ pullRequest: services.open(repository, number, 100), at: Date.now() });
    await wait(ARRIVAL_MS / PULL_REQUESTS);
  }
  const requests = Math.round((services.gitHubRequests - before.requests) / ((Date.now() - before.at) / 60_000));
  await waitUntil(async () => (await prisma.review.count({ where: { publishedAt: { not: null } } })) === PULL_REQUESTS, 180_000);

  const reviews = await prisma.review.findMany({ include: { pullRequest: true } });
  expect(reviews).toHaveLength(PULL_REQUESTS);
  for (const { pullRequest } of opened) expect(pullRequest.summaries).toHaveLength(1);
  expect(services.errors).toEqual([]);
  const seconds = (column: 'createdAt' | 'publishedAt') =>
    reviews
      .map((review) => (review[column]!.getTime() - opened.find(({ pullRequest }) => pullRequest.number === review.pullRequest.number)!.at) / 1000)
      .sort((a, b) => a - b);
  const describe = (values: number[]) => ({
    median: values[Math.floor(values.length / 2)]!.toFixed(1),
    max: values.at(-1)!.toFixed(1),
  });
  console.table({ 'Review requested (s)': describe(seconds('createdAt')), 'Summary published (s)': describe(seconds('publishedAt')) });
  console.log('Requests to GitHub in a minute, with the reviews and no unchanged answers', requests);
  expect(seconds('createdAt').at(-1)).toBeLessThan(120);
});
