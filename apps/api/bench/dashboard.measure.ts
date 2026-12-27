import 'reflect-metadata';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '@slopslap/backend';
import { afterAll, beforeAll, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';
import { readCookies, returnFromGitHub, startSignIn } from '../test/sign-in.js';
import { grantsOf, installationOf, REPOSITORIES, simulateGitHub, USERS } from './simulated-github.js';

/** 30 days of the early beta workload (NFR-SCALE-001). */
const REVIEWS = 500 * 30;
const REVIEWS_PER_PULL_REQUEST = 3;
/** Requests in progress at any time. */
const CONCURRENCY = 5;
const SAMPLES = 1000;

const OPERATIONS = { overview: 2, repositories: 1, history: 4, report: 2, settings: 1 };
type Operation = keyof typeof OPERATIONS;
const MIX = (Object.keys(OPERATIONS) as Operation[]).flatMap((name) => Array<Operation>(OPERATIONS[name]).fill(name));

let app: INestApplication;
let address: string;
const github = simulateGitHub();
const cookies: string[] = [];
/** For each repository on GitHub, its ID in Slopslap and one of its reviews. */
const repositories = new Map<number, { id: string; reviewId: string }>();

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication();
  configureApp(app);
  await app.listen(0);
  address = `http://localhost:${(app.getHttpServer().address() as AddressInfo).port}`;
  await fill(app.get(PrismaService));
  await Promise.all(
    Array.from({ length: USERS }, async (_, user) => {
      const { state, cookies: started } = await startSignIn(app);
      const response = await returnFromGitHub(app, started, { code: String(user), state });
      cookies[user] = readCookies(response);
    }),
  );
});

afterAll(() => app.close());

async function fill(prisma: PrismaService): Promise<void> {
  const range = (length: number) => Array.from({ length }, (_, index) => index);
  await prisma.repository.createMany({
    data: range(REPOSITORIES).map((index) => ({
      id: `repository-${index + 1}`,
      githubId: String(index + 1),
      installationId: String(installationOf(index + 1)),
      owner: `org-${installationOf(index + 1)}`,
      name: `repo-${index + 1}`,
    })),
  });
  await prisma.pullRequest.createMany({
    data: range(REVIEWS / REVIEWS_PER_PULL_REQUEST).map((index) => ({
      id: `pull-${index}`,
      repositoryId: `repository-${(index % REPOSITORIES) + 1}`,
      number: index + 1,
      // One in five is still open.
      scheduledSha: index % 5 === 0 ? 'sha-2' : null,
    })),
  });
  const start = Date.now() - 30 * 24 * 60 * 60_000;
  await prisma.review.createMany({
    data: range(REVIEWS).map((index) => {
      const createdAt = new Date(start + index * 172_800);
      return {
        id: `review-${index}`,
        pullRequestId: `pull-${Math.floor(index / REVIEWS_PER_PULL_REQUEST)}`,
        headSha: `sha-${index % REVIEWS_PER_PULL_REQUEST}`,
        status: index % 20 === 1 ? 'failed' : index % 20 === 3 ? 'partial' : 'completed',
        createdAt,
        finishedAt: new Date(createdAt.getTime() + 60_000),
        filesTotal: 5,
        filesReviewed: 5,
        gaps: [],
      } as const;
    }),
  });
  await prisma.reviewedBundle.createMany({
    data: range(REVIEWS).map((index) => ({
      id: `bundle-${index}`, reviewId: `review-${index}`, key: 'k', paths: ['src/a.ts'], gaps: [], unsupported: 0, promptVersion: 'x',
    })),
  });
  const text = 'A sentence of the usual length that describes the problem. '.repeat(3);
  const location = { path: 'src/a.ts', startLine: 1, endLine: 2 };
  const candidate = { location, category: 'logic', severity: 'high', claim: text, trigger: text, consequence: text, openQuestion: null };
  await prisma.finding.createMany({
    data: range(REVIEWS * 4).map((index) => ({
      bundleId: `bundle-${Math.floor(index / 4)}`,
      position: index % 4,
      kind: 'defect' as const,
      outcome: index % 2 === 0 ? ('valid' as const) : ('invalid' as const),
      candidate,
      evidence: [{ ...location, observation: text }],
    })),
  });
  await prisma.inferenceUsage.createMany({
    data: range(REVIEWS * 5).map((index) => ({
      generationId: `generation-${index}`, reviewId: `review-${Math.floor(index / 5)}`, attempt: 1, stage: 'candidates' as const,
      requestedModel: 'm', model: 'm', inputTokens: 4000, outputTokens: 500, durationMs: 1,
    })),
  });
  await prisma.$executeRaw`ANALYZE`;
  for (let id = 1; id <= REPOSITORIES; id++) {
    repositories.set(id, { id: `repository-${id}`, reviewId: `review-${(id - 1) * REVIEWS_PER_PULL_REQUEST}` });
  }
}

function pathOf(operation: Operation, user: number): string {
  // Everyone administers the first repository in their list.
  const { id, reviewId } = repositories.get([...grantsOf(user).keys()][0]!)!;
  return {
    overview: '/overview',
    repositories: '/repositories',
    history: `/repositories/${id}/reviews`,
    report: `/repositories/${id}/reviews/${reviewId}`,
    settings: `/repositories/${id}/settings`,
  }[operation];
}

/** Return the time until the whole answer has arrived, or null after an error. */
async function measure(operation: Operation, user: number): Promise<number | null> {
  const start = performance.now();
  const response = await fetch(address + pathOf(operation, user), { headers: { cookie: cookies[user]! } });
  const text = await response.text();
  const duration = performance.now() - start;
  return response.ok && !text.includes('"incomplete":true') ? duration : null;
}

function percentile(sorted: number[], share: number): number {
  return Math.round(sorted[Math.max(0, Math.ceil(sorted.length * share) - 1)] ?? Number.NaN);
}

it('NFR-PERF-002: measure the reads of the dashboard', async () => {
  const names = Object.keys(OPERATIONS) as Operation[];
  const report = (label: string, results: { operation: Operation; duration: number | null }[]) => {
    console.log(label);
    console.table(
      names.map((operation) => {
        const own = results.filter((result) => result.operation === operation);
        const times = own.flatMap(({ duration }) => duration ?? []).sort((a, b) => a - b);
        const errors = own.length - times.length;
        return { operation, samples: own.length, errors, p50: percentile(times, 0.5), p95: percentile(times, 0.95), max: percentile(times, 1) };
      }),
    );
  };

  // The first request of a user after a start of the API knows nothing about earlier checks. Report it separately.
  const first: { operation: Operation; duration: number | null }[] = [];
  for (let user = 0; user < USERS; user += names.length) {
    // Shift the operations, so users with many repositories take part in each of them.
    const shifted = names.map((_, index) => names[(index + user / names.length) % names.length]!);
    first.push(...(await Promise.all(shifted.map(async (operation, index) => ({ operation, duration: await measure(operation, user + index) })))));
  }
  report('First visits, 5 at once', first);

  const requests: Record<string, number> = {};
  for (const [label, user] of [['5 repositories', 1], ['20 repositories', 10]] as const) {
    await measure('overview', user);
    const before = github.requests;
    await measure('overview', user);
    requests[`overview, ${label}`] = github.requests - before;
  }
  console.log('Requests to GitHub', requests);

  for (let user = 0; user < USERS; user += 10) {
    await Promise.all(Array.from({ length: 10 }, (_, index) => measure('overview', user + index)));
  }
  const results: { operation: Operation; duration: number | null }[] = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      while (next < SAMPLES) {
        const index = next++;
        const operation = MIX[index % MIX.length]!;
        results.push({ operation, duration: await measure(operation, Math.floor(Math.random() * USERS)) });
      }
    }),
  );
  report(`Later visits, ${CONCURRENCY} at once`, results);
});
