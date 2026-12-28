import { type ChildProcess, spawn } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { createWriteStream, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type BackendConfig, PrismaService } from '@slopslap/backend';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { grantsOf, installationOf, REPOSITORIES, USERS } from './simulated-github.js';
import { type PullRequest, SimulatedServices } from './simulated-services.js';

/** The workload of one day (NFR-SCALE-001), in a few minutes. */
const REVIEWS = 500;
const ARRIVAL_MS = 240 * 1000;
/** How often a pull request has this many changed lines. */
const SIZES: [lines: number, share: number][] = [[100, 0.4], [200, 0.3], [500, 0.2], [1000, 0.1]];
/** The others are opened pull requests. */
const PUSHES = 0.2;
const MANUAL = 0.25;
const DUPLICATE_DELIVERIES = 0.05;
const READERS = 5;
const PAUSE_BETWEEN_READS_MS = 1000;
const PUSH_DELAY_MS = 60 * 1000;

/** The benchmark of NFR-PERF-001. With 20 samples, P95 is the second longest. */
const BENCHMARK_REVIEWS = 20;
const BENCHMARK_LINES = 1000;
const CONCURRENT_REVIEWS = 5;

/** A real model costs money. Without a name, the model is simulated and the time of a review says nothing. */
const MODEL = process.env.MEASURE_MODEL;
const PORT = process.env.MEASURE_PORT ?? '3100';
const API_URL = `http://localhost:${PORT}`;
const { WEB_URL, GITHUB_WEBHOOK_SECRET, DATABASE_URL } = process.env as Record<string, string>;

const services = new SimulatedServices();
const prisma = new PrismaService({ databaseUrl: DATABASE_URL! } as BackendConfig);
const logs = join(mkdtempSync(join(tmpdir(), 'slopslap-measure-')), 'processes.log');
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitUntil(check: () => Promise<boolean>, timeoutMs: number, intervalMs: number): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`This took more than ${timeoutMs / 1000} seconds. See ${logs}.`);
    await wait(intervalMs);
  }
}
let environment: NodeJS.ProcessEnv;
let api: ChildProcess;
let worker: ChildProcess;
const cookies: string[] = [];
let lastNumber = 0;

function start(app: 'api' | 'worker'): ChildProcess {
  const child = spawn(process.execPath, ['--import', new URL('redirect.mjs', import.meta.url).href, 'dist/main.js'], {
    cwd: new URL(`../../${app}`, import.meta.url),
    env: environment,
  });
  const file = createWriteStream(logs, { flags: 'a' });
  child.stdout!.pipe(file);
  child.stderr!.pipe(file);
  return child;
}

async function stop(child: ChildProcess | undefined, signal: NodeJS.Signals = 'SIGTERM'): Promise<void> {
  if (!child || child.exitCode !== null || child.signalCode) return;
  const ended = new Promise((resolve) => child.once('exit', resolve));
  child.kill(signal);
  await ended;
}

beforeAll(async () => {
  const hosts = ['github.com', 'api.github.com', ...(MODEL ? [] : ['openrouter.ai'])];
  environment = {
    ...process.env,
    ...{ PORT, API_URL, SIMULATION_URL: await services.start(), SIMULATED_HOSTS: hosts.join() },
    // Database 5, so a measurement never touches another queue.
    REDIS_URL: 'redis://localhost:6379/5',
    REVIEW_MODEL: MODEL ?? 'simulated/model',
    OPENROUTER_API_KEY: MODEL ? process.env.OPENROUTER_API_KEY : 'simulated',
  };
  const ids = Array.from({ length: REPOSITORIES }, (_, index) => index + 1);
  await prisma.repository.createMany({
    data: ids.map((id) => ({
      ...{ id: `repository-${id}`, githubId: String(id), installationId: String(installationOf(id)) },
      ...{ owner: `org-${installationOf(id)}`, name: `repo-${id}` },
    })),
  });
  api = start('api');
  worker = start('worker');
  await waitUntil(() => fetch(`${API_URL}/health/ready`).then(({ ok }) => ok, () => false), 30_000, 100);
  await Promise.all(Array.from({ length: USERS }, async (_, user) => (cookies[user] = await signIn(user))));
});

afterAll(async () => {
  await Promise.all([stop(worker), stop(api)]);
  services.stop();
  await prisma.$disconnect();
});

async function signIn(user: number): Promise<string> {
  const read = (response: Response) => response.headers.getSetCookie().map((cookie) => cookie.split(';')[0]).join('; ');
  const started = await fetch(`${API_URL}/api/auth/sign-in/social`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: WEB_URL! },
    body: JSON.stringify({ provider: 'github', callbackURL: WEB_URL }),
  });
  const { url } = (await started.json()) as { url: string };
  const query = new URLSearchParams({ code: String(user), state: new URL(url).searchParams.get('state')! });
  const callback = `${API_URL}/api/auth/callback/github?${query}`;
  return read(await fetch(callback, { headers: { cookie: read(started) }, redirect: 'manual' }));
}

type Trigger = 'opened' | 'push' | 'manual';
interface Submission {
  pullRequest: PullRequest;
  trigger: Trigger;
  /** When the review is due, so for a push after the wait for further pushes. */
  dueAt: number;
}
/** How long each answer took, or null after an error. */
const answers: Record<string, (number | null)[]> = {};

async function measure(name: string, path: string, init: RequestInit, isValid: (text: string) => boolean): Promise<void> {
  const started = performance.now();
  const response = await fetch(API_URL + path, init);
  const isRight = isValid(await response.text()) && response.ok;
  (answers[name] ??= []).push(isRight ? performance.now() - started : null);
}

async function deliver({ repository, number }: PullRequest, action: string, copies: number): Promise<void> {
  const installation = { id: installationOf(repository) };
  const body = JSON.stringify({ action, number, repository: { id: repository }, installation });
  const headers = {
    ...{ 'content-type': 'application/json', 'x-github-event': 'pull_request', 'x-github-delivery': randomUUID() },
    'x-hub-signature-256': `sha256=${createHmac('sha256', GITHUB_WEBHOOK_SECRET!).update(body).digest('hex')}`,
  };
  const send = () => measure('Webhook', '/webhooks/github', { method: 'POST', body, headers }, (text) => /accepted|duplicate/.test(text));
  await Promise.all(Array.from({ length: copies }, send));
}

async function submit(size: number, trigger: Trigger, copies = 1): Promise<Submission> {
  const user = Math.floor(Math.random() * USERS);
  // The first four repositories of a user are the ones where they may request reviews.
  const repository = [...grantsOf(user).keys()][Math.floor(Math.random() * 4)]!;
  const pullRequest = services.open(repository, ++lastNumber, size);
  const dueAt = Date.now() + (trigger === 'push' ? PUSH_DELAY_MS : 0);
  if (trigger === 'manual') {
    const path = `/repositories/repository-${repository}/pull-requests/${pullRequest.number}/reviews`;
    const headers = { cookie: cookies[user]!, origin: WEB_URL! };
    await measure('Manual request', path, { method: 'POST', headers }, () => true);
  } else await deliver(pullRequest, trigger === 'push' ? 'synchronize' : 'opened', copies);
  return { pullRequest, trigger, dueAt };
}

const READS = {
  Overview: () => '/overview',
  'Repository list': () => '/repositories',
  History: (id: number) => `/repositories/repository-${id}/reviews`,
  Report: (id: number, reviewId: string) => `/repositories/repository-${id}/reviews/${reviewId}`,
  Settings: (id: number) => `/repositories/repository-${id}/settings`,
};
type Read = keyof typeof READS;
const READ_MIX: Read[] = [
  ...(['Overview', 'Overview', 'Repository list', 'History', 'History'] as const),
  ...(['History', 'History', 'Report', 'Report', 'Settings'] as const),
];

/** Read the dashboard like a user until the reviews are finished. */
async function readDashboard(isDone: () => boolean, known: Set<string>): Promise<void> {
  while (!isDone()) {
    const user = Math.floor(Math.random() * USERS);
    // Everyone administers the first repository in their list.
    const repository = [...grantsOf(user).keys()][0]!;
    let read = READ_MIX[Math.floor(Math.random() * READ_MIX.length)]!;
    const where = { pullRequest: { repositoryId: `repository-${repository}` }, publishedAt: { not: null } };
    const review = read === 'Report' ? await prisma.review.findFirst({ where }) : null;
    if (read === 'Report' && !review) read = 'History';
    const path = READS[read](repository, review?.id ?? '');
    // The API remembers names from earlier permission checks. These two pages check all repositories of the user.
    const isWide = read === 'Overview' || read === 'Repository list';
    const key = isWide ? `${user}` : `${user}/${repository}`;
    const name = known.has(key) || known.has(`${user}`) ? read : isWide ? 'First visit, all repositories' : 'First visit, one repository';
    known.add(key);
    await measure(name, path, { headers: { cookie: cookies[user]! } }, (text) => !text.includes('"incomplete":true'));
    await wait(Math.random() * 2 * PAUSE_BETWEEN_READS_MS);
  }
}

function percentile(sorted: number[], share: number): number {
  return sorted[Math.max(0, Math.ceil(sorted.length * share) - 1)] ?? Number.NaN;
}

/** Describe durations in milliseconds, in the given unit. */
function describe(values: number[], unit = 1, digits = 0) {
  const sorted = values.toSorted((a, b) => a - b);
  const show = (value: number) => Number((value / unit).toFixed(digits));
  return { samples: sorted.length, p50: show(percentile(sorted, 0.5)), p95: show(percentile(sorted, 0.95)), max: show(percentile(sorted, 1)) };
}

/** Read what became of the reviews, and check what must hold for any workload. */
async function inspect(submissions: Submission[]) {
  const reviews = await prisma.review.findMany({
    where: { pullRequest: { number: { in: submissions.map(({ pullRequest }) => pullRequest.number) } } },
    include: { trace: true, usage: true, pullRequest: { select: { number: true } } },
  });
  const byNumber = new Map(submissions.map((submission) => [submission.pullRequest.number, submission]));
  const attempts = reviews.flatMap(({ trace }) => trace.filter(({ operation }) => operation === 'attempt'));
  const starts = attempts.map((attempt) => attempt.startedAt.getTime());
  const isRunning = (time: number) => attempts.filter(({ startedAt, finishedAt }) => startedAt.getTime() <= time && time < finishedAt.getTime());
  const count = (status: string) => reviews.filter((review) => review.status === status).length;
  const completed = reviews.filter(({ status }) => status === 'completed');
  const latency = completed.map((review) => ({
    ms: review.finishedAt!.getTime() - byNumber.get(review.pullRequest.number)!.dueAt,
    submission: byNumber.get(review.pullRequest.number)!,
  }));
  const steps = reviews.flatMap(({ trace }) => trace);
  const durations = (operation: string) =>
    steps.filter((step) => step.operation === operation).map(({ startedAt, finishedAt }) => finishedAt.getTime() - startedAt.getTime());
  const usage = reviews.flatMap((review) => review.usage);
  const sum = (values: (number | null)[]) => values.reduce<number>((total, value) => total + (value ?? 0), 0);

  // One review and one summary for each pull request, however often an event or an attempt was repeated.
  expect(reviews).toHaveLength(submissions.length);
  for (const { pullRequest } of submissions) {
    expect(pullRequest.summaries).toHaveLength(1);
    expect(new Set(pullRequest.inlineComments.map(({ body }) => body)).size).toBe(pullRequest.inlineComments.length);
  }
  expect(services.leaks).toEqual([]);
  expect(services.errors).toEqual([]);
  expect(readFileSync(logs, 'utf8')).not.toMatch(/confidential-|ghu_/);

  return {
    reviews,
    latency,
    outcomes: {
      ...{ completed: completed.length, partial: count('partial'), failed: count('failed'), cancelled: count('cancelled') },
      unfinished: reviews.filter(({ finishedAt }) => !finishedAt).length,
      retried: reviews.filter((review) => review.attempts > 1).length,
      mostAtOnce: Math.max(...starts.map((time) => isRunning(time).length)),
      secondsWithFive: Math.round(secondsWith(CONCURRENT_REVIEWS, attempts)),
    },
    steps: Object.fromEntries(
      ['dispatch', 'queue', 'context', 'candidates', 'verification', 'summary', 'inlineComments', 'attempt'].map((name) => [name, describe(durations(name))]),
    ),
    model: {
      requests: usage.length,
      inputTokens: sum(usage.map(({ inputTokens }) => inputTokens)),
      outputTokens: sum(usage.map(({ outputTokens }) => outputTokens)),
      cost: sum(usage.map(({ cost }) => Number(cost))),
      providers: [...new Set(usage.map(({ provider }) => provider))].join(),
    },
  };
}

/** For how long at least this many attempts ran at the same time. */
function secondsWith(minimum: number, attempts: { startedAt: Date; finishedAt: Date }[]): number {
  const changes = attempts.flatMap(({ startedAt, finishedAt }) => [[startedAt.getTime(), 1], [finishedAt.getTime(), -1]] as const);
  let [running, total, last] = [0, 0, 0];
  for (const [time, change] of changes.toSorted((a, b) => a[0] - b[0] || a[1] - b[1])) {
    if (running >= minimum) total += time - last;
    [running, last] = [running + change, time];
  }
  return total / 1000;
}

const countFinished = () => prisma.review.count({ where: { finishedAt: { not: null } } });

it.skipIf(MODEL)('NFR-SCALE-001: measure one day of the early beta, in minutes', async () => {
  // Choose the exact shares, in a random order.
  const shuffled = <T>(values: T[]) => values.map((value) => [Math.random(), value] as const).sort(([a], [b]) => a - b).map(([, value]) => value);
  const sizes = shuffled(SIZES.flatMap(([lines, share]) => Array<number>(Math.round(REVIEWS * share)).fill(lines)));
  const triggers = shuffled(
    Array.from({ length: REVIEWS }, (_, index): Trigger => (index < REVIEWS * PUSHES ? 'push' : index < REVIEWS * (PUSHES + MANUAL) ? 'manual' : 'opened')),
  );
  let isDone = false;
  const known = new Set<string>();
  const readers = Array.from({ length: READERS }, () => readDashboard(() => isDone, known));

  const startedAt = Date.now();
  const crash = (async () => {
    await wait(ARRIVAL_MS / 3);
    const crashedAt = Date.now();
    await stop(worker, 'SIGKILL');
    const interrupted = await prisma.review.findMany({ where: { status: 'running' }, select: { id: true, attempts: true } });
    worker = start('worker');
    return { crashedAt, interrupted };
  })();
  const pending: Promise<Submission>[] = [];
  for (const [index, size] of sizes.entries()) {
    const copies = Math.random() < DUPLICATE_DELIVERIES ? 2 : 1;
    pending.push(submit(size, triggers[index]!, copies));
    // Random gaps, as if nobody coordinated. Together they take the planned time.
    await wait((-Math.log(1 - Math.random()) * ARRIVAL_MS) / REVIEWS);
  }
  const submissions = await Promise.all(pending);
  await waitUntil(async () => (await countFinished()) === REVIEWS, 15 * 60_000, 1000);
  const minutes = (Date.now() - startedAt) / 60_000;
  isDone = true;
  await Promise.all(readers);

  const { reviews, latency, outcomes, steps, model } = await inspect(submissions);
  const { crashedAt, interrupted } = await crash;
  const resumed = interrupted.map(({ id, attempts }) => {
    const next = reviews.find((review) => review.id === id)!.trace.filter(({ operation, attempt }) => operation === 'context' && attempt > attempts);
    return Math.min(...next.map((step) => step.startedAt.getTime())) - crashedAt;
  });
  console.log(`${REVIEWS} reviews in ${minutes.toFixed(1)} minutes`, outcomes, 'model', { ...model, failures: services.modelFailures });
  console.log('Requests to GitHub', services.gitHubRequests);
  console.log('Interrupted by a crash of the worker, in seconds until each continued', resumed.map((ms) => Math.round(ms / 1000)));
  console.table(Object.fromEntries(Object.entries(answers).map(([name, times]) => {
    const right = times.filter((time) => time !== null);
    return [name, { ...describe(right), errors: times.length - right.length }];
  })));
  console.table(steps);
  console.log('Seconds from due to published, with a simulated model');
  console.table(Object.fromEntries(SIZES.map(([lines]) => [`${lines} lines`, describe(latency.filter(({ submission }) => submission.pullRequest.size === lines).map(({ ms }) => ms), 1000, 1)])));
  expect(outcomes.mostAtOnce).toBeGreaterThanOrEqual(CONCURRENT_REVIEWS);
  expect(resumed.length).toBeGreaterThan(0);
});

it('NFR-PERF-001: measure reviews of 1,000 changed lines, five at a time', async () => {
  const submissions: Submission[] = [];
  await Promise.all(
    Array.from({ length: CONCURRENT_REVIEWS }, async (_, slot) => {
      for (let index = slot; index < BENCHMARK_REVIEWS; index += CONCURRENT_REVIEWS) {
        const submission = await submit(BENCHMARK_LINES, 'opened');
        submissions.push(submission);
        const where = { finishedAt: { not: null }, pullRequest: { number: submission.pullRequest.number } };
        await waitUntil(async () => (await prisma.review.count({ where })) === 1, 10 * 60_000, 250);
      }
    }),
  );
  const { latency, outcomes, steps, model } = await inspect(submissions);
  console.log(`${BENCHMARK_REVIEWS} reviews of ${BENCHMARK_LINES} lines with ${MODEL ?? 'a simulated model'}`, outcomes, model);
  console.log('Seconds from due to published', describe(latency.map(({ ms }) => ms), 1000, 1), latency.map(({ ms }) => Math.round(ms / 1000)).sort((a, b) => a - b).join(' '));
  console.table(steps);
});
