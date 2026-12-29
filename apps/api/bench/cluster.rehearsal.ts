import { execFile, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { type BackendConfig, PrismaService } from '@slopslap/backend';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { installationOf } from './simulated-github.js';
import { type PullRequest, SimulatedServices } from './simulated-services.js';
import { createEvent, signIn } from './simulated-users.js';

/**
 * Rehearses releases and failures in a local cluster (M12). scripts/kubernetes-test.sh prepares the cluster and starts
 * this. The model takes 10 times as long as in a measurement, so that something is always in progress.
 */
const SLOWNESS = 10;
const LINES = 500;
/** As many as two workers review at once. */
const REVIEWS = 10;
const RECOVERY_LIMIT_MS = 300 * 1000;
const RECOVERY_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
/** How long the disconnected repository still exists when the backup is made. */
const REMAINING_MS = 60 * 1000;
/** Its user administers repositories 1 and 8. */
const USER = 0;
const [CONNECTED, DISCONNECTED] = [1, 8];

const { NODE_ADDRESS, GATEWAY_ADDRESS, GITHUB_WEBHOOK_SECRET, POSTGRES_PASSWORD } = process.env as Record<string, string>;
const [API, WEB] = [`http://${NODE_ADDRESS}:30080`, `http://${NODE_ADDRESS}:30081`];
const WEB_ORIGIN = 'http://web.slopslap.svc.cluster.local:3000';
const ROOT = fileURLToPath(new URL('../../..', import.meta.url));

const services = new SimulatedServices({ host: '0.0.0.0', slowness: SLOWNESS, failureRate: 0 });
const work = mkdtempSync(join(tmpdir(), 'slopslap-rehearsal-'));
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const runFile = promisify(execFile);
const run = async (command: string, args: string[], env = {}) =>
  (await runFile(command, args, { cwd: ROOT, env: { ...process.env, ...env }, maxBuffer: 2 ** 26 })).stdout;
const kubectl = (...args: string[]) => run('kubectl', ['-n', 'slopslap', ...args]);
const release = (overlay: string) => run('sh', ['scripts/release.sh', `deploy/kubernetes/${overlay}`]);

let database = 'slopslap';
let prisma: PrismaService;
let closeDatabase: () => Promise<void>;
let lastNumber = 0;

async function waitUntil(what: string, check: () => Promise<boolean>, timeoutMs: number): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`Waited more than ${timeoutMs / 1000} seconds: ${what}`);
    await wait(250);
  }
}

/** Read the database through kubectl, because the cluster lets nobody else in. */
async function openDatabase(): Promise<void> {
  const forward = spawn('kubectl', ['-n', 'slopslap', 'port-forward', 'deployment/postgres', '15432:5432'], { stdio: 'ignore' });
  prisma = new PrismaService({
    databaseUrl: `postgresql://slopslap:${POSTGRES_PASSWORD}@localhost:15432/${database}`,
  } as BackendConfig);
  closeDatabase = async () => {
    await prisma.$disconnect();
    const ended = new Promise((resolve) => forward.once('exit', resolve));
    forward.kill();
    await ended;
  };
  await waitUntil('the database', () => prisma.$queryRaw`SELECT 1`.then(() => true, () => false), 30_000);
}

/** Use a new connection each time, as different clients do, and return the status, or 0 without an answer. */
function send(url: string, { method = 'GET', headers = {}, body = '' } = {}): Promise<number> {
  return new Promise((resolve) => {
    const sent = request(url, { method, headers, agent: false, timeout: 10_000 }, (response) => {
      response.resume();
      response.once('end', () => resolve(response.statusCode!));
      response.once('error', () => resolve(0));
    });
    sent.once('error', () => resolve(0));
    sent.once('timeout', () => sent.destroy());
    sent.end(body);
  });
}

async function open(count: number, lines = LINES): Promise<PullRequest[]> {
  const pullRequests = Array.from({ length: count }, () => services.open(CONNECTED, ++lastNumber, lines));
  const statuses = await Promise.all(pullRequests.map((one) => deliver(one)));
  expect(new Set(statuses)).toEqual(new Set([200]));
  return pullRequests;
}
const deliver = (one: PullRequest, action = 'opened') =>
  send(`${API}/webhooks/github`, createEvent(one, action, GITHUB_WEBHOOK_SECRET!));

const reviewsOf = (pullRequests: PullRequest[]) =>
  prisma.review.findMany({
    where: { pullRequest: { number: { in: pullRequests.map(({ number }) => number) } } },
    include: { trace: true },
  });
const waitForRunning = (pullRequests: PullRequest[], count: number) =>
  waitUntil(
    `${count} running reviews`,
    async () => (await reviewsOf(pullRequests)).filter(({ status }) => status === 'running').length >= count,
    60_000,
  );

/** Every pull request ends with one completed review and one summary, whatever happened in between. */
async function expectOneResultEach(pullRequests: PullRequest[]) {
  await waitUntil(
    'finished reviews',
    async () => {
      const reviews = await reviewsOf(pullRequests);
      return reviews.length >= pullRequests.length && reviews.every(({ finishedAt }) => finishedAt);
    },
    8 * 60_000,
  );
  const reviews = await reviewsOf(pullRequests);
  for (const { id, attempts, trace } of reviews.filter(({ status }) => status !== 'completed')) {
    const problems = trace.filter(({ outcome }) => outcome !== 'succeeded');
    console.log('Not completed', id, 'attempts', attempts, JSON.stringify(problems));
  }
  expect(reviews.map(({ status }) => status)).toEqual(pullRequests.map(() => 'completed'));
  for (const { summaries, inlineComments } of pullRequests) {
    expect(summaries).toHaveLength(1);
    expect(new Set(inlineComments.map(({ body }) => body)).size).toBe(inlineComments.length);
  }
  return reviews;
}

/** Use Slopslap as GitHub and a browser would while something happens, and count the requests that failed. */
async function useDuring<T>(happens: () => Promise<T>) {
  let isOver = false;
  const statuses: Record<string, Record<number, number>> = {};
  const opened: PullRequest[] = [];
  const repeat = async (name: string, pauseMs: number, ask: () => Promise<number>) => {
    const counts: Record<number, number> = (statuses[name] = {});
    while (!isOver) {
      const status = await ask();
      counts[status] = (counts[status] ?? 0) + 1;
      await wait(pauseMs);
    }
  };
  const uses = [
    repeat('webhook', 1000, () => {
      opened.push(services.open(CONNECTED, ++lastNumber, 100));
      return deliver(opened.at(-1)!);
    }),
    repeat('api', 50, () => send(`${API}/health`)),
    repeat('dashboard', 100, () => send(`${WEB}/`)),
  ];
  const result = await happens().finally(() => (isOver = true));
  await Promise.all(uses);
  console.log('Answers by status', statuses);
  expect(Object.keys(statuses.webhook!)).toEqual(['200']);
  expect(Object.keys(statuses.api!)).toEqual(['200']);
  expect(Object.keys(statuses.dashboard!)).toEqual(['200']);
  return { result, opened };
}

/** Wait until the containers of the previous release have stopped. Two of each app remain. */
const waitForPrevious = () =>
  waitUntil(
    'the end of the previous containers',
    async () => (await kubectl('get', 'pods', '-l', 'app in (api, web, worker)', '-o', 'name')).trim().split('\n').length === 6,
    4 * 60_000,
  );
const hasNewSchema = async () =>
  (await prisma.$queryRaw<unknown[]>`SELECT 1 FROM information_schema.columns WHERE column_name = 'rehearsal'`).length > 0;

beforeAll(async () => {
  const address = new URL(await services.start());
  const url = `http://${GATEWAY_ADDRESS}:${address.port}`;
  const redirect = fileURLToPath(new URL('redirect.mjs', import.meta.url));
  await kubectl('create', 'configmap', 'simulation', `--from-literal=url=${url}`, `--from-file=redirect.mjs=${redirect}`);
  const migration = join(ROOT, 'deploy/kubernetes/rehearsal-next/migration.sql');
  await kubectl('create', 'configmap', 'next-migration', `--from-file=${migration}`);
  await release('rehearsal');
  // They use the real GitHub.
  await waitForPrevious();
  await openDatabase();
  await prisma.repository.createMany({
    data: [CONNECTED, DISCONNECTED].map((id) => ({
      ...{ id: `repository-${id}`, githubId: String(id), installationId: String(installationOf(id)) },
      ...{ owner: `org-${installationOf(id)}`, name: `repo-${id}` },
    })),
  });
});
afterEach(() => {
  expect(services.errors).toEqual([]);
  expect(services.leaks).toEqual([]);
});
afterAll(async () => {
  await closeDatabase?.();
  services.stop();
  rmSync(work, { recursive: true });
});

it('NFR-REL-007: a release interrupts neither reviews nor requests', async () => {
  expect(await hasNewSchema()).toBe(false);
  const active = await open(REVIEWS);
  await waitForRunning(active, 5);

  const { opened } = await useDuring(() => release('rehearsal-next'));

  expect(await hasNewSchema()).toBe(true);
  const reviews = await expectOneResultEach([...active, ...opened]);
  console.log('Attempts for each review', reviews.map(({ attempts }) => attempts).join(' '));
  await waitForPrevious();
});

it('a rollback works with the migrated schema', async () => {
  const active = await open(REVIEWS);
  await waitForRunning(active, 5);

  const { opened } = await useDuring(() => release('rehearsal'));

  expect(await hasNewSchema()).toBe(true);
  await expectOneResultEach([...active, ...opened]);
  await waitForPrevious();
});

let backup: string;
let kept: PullRequest;

it('NFR-SEC-003: a backup is saved without the private key', async () => {
  [kept] = (await open(1, 100)) as [PullRequest];
  await expectOneResultEach([kept]);
  const pullRequest = { create: { number: 1, repositoryId: `repository-${DISCONNECTED}` } };
  await prisma.review.create({ data: { id: 'review-expired', headSha: 'e'.repeat(40), status: 'completed', pullRequest } });
  await prisma.repository.update({
    where: { id: `repository-${DISCONNECTED}` },
    data: { disconnectedAt: new Date(Date.now() - RECOVERY_WINDOW_MS + REMAINING_MS) },
  });
  await signIn(API, WEB_ORIGIN, USER);
  expect(await prisma.session.count()).toBeGreaterThan(0);

  const keys = join(ROOT, 'packages/backend/dist/backup/cli.js');
  await run(process.execPath, [keys, 'keys', work], { BACKUP_PASSPHRASE: 'rehearsal' });
  await kubectl('create', 'configmap', 'slopslap-backup', `--from-file=${join(work, 'backup-public.pem')}`);
  await kubectl('create', 'job', 'backup-now', '--from=cronjob/backup');
  await kubectl('wait', 'job/backup-now', '--for=condition=complete', '--timeout=2m');
  backup = /slopslap-\S+\.backup/.exec(await kubectl('logs', 'job/backup-now'))![0];
});

it('NFR-REL-007: reviews continue within 300 seconds after every worker is killed', async () => {
  const active = await open(REVIEWS);
  await waitForRunning(active, 5);

  const killedAt = Date.now();
  await kubectl('delete', 'pods', '-l', 'app=worker', '--force', '--grace-period=0');
  const interrupted = (await reviewsOf(active)).filter(({ status }) => status === 'running');
  expect(interrupted.length).toBeGreaterThan(0);

  const reviews = await expectOneResultEach(active);
  const delays = interrupted.map(({ id, attempts }) => {
    const { trace } = reviews.find((review) => review.id === id)!;
    const next = trace.filter(({ operation, attempt }) => operation === 'context' && attempt > attempts);
    return Math.min(...next.map(({ startedAt }) => startedAt.getTime())) - killedAt;
  });
  console.log('Seconds until each interrupted review continued', delays.map((ms) => Math.round(ms / 1000)).join(' '));
  expect(Math.max(...delays)).toBeLessThanOrEqual(RECOVERY_LIMIT_MS);
});

it('FR-REPO-004: a restored backup brings back no expired data, and reviews continue', async () => {
  const [lost] = (await open(1, 100)) as [PullRequest];
  await expectOneResultEach([lost]);
  await closeDatabase();
  // The old database is gone, as after a failure of its storage.
  const psql = (sql: string) => kubectl('exec', 'deployment/postgres', '--', 'psql', '-U', 'slopslap', '-d', 'postgres', '-c', sql);
  await psql('DROP DATABASE slopslap WITH (FORCE)');
  await psql('CREATE DATABASE restored');
  database = 'restored';

  const startedAt = Date.now();
  const restore = (passphrase: string) =>
    run('sh', ['scripts/restore.sh', 'slopslap', backup, join(work, 'backup-private.pem')], {
      DATABASE_URL: `postgresql://slopslap:${POSTGRES_PASSWORD}@postgres:5432/restored`,
      BACKUP_PASSPHRASE: passphrase,
    });
  await expect(restore('wrong')).rejects.toThrow('The restore failed.');
  await restore('rehearsal');
  // The apps are ready a moment before the cluster sends them requests.
  await waitUntil('the API', async () => (await send(`${API}/health`)) === 200, 30_000);
  console.log('Seconds to restore, with one failed attempt', Math.round((Date.now() - startedAt) / 1000));
  await openDatabase();

  // The repository expired after the backup, so the backup still contains it.
  const cookie = await signIn(API, WEB_ORIGIN, USER);
  const read = (id: number) => send(`${API}/repositories/repository-${id}/reviews`, { headers: { cookie } });
  expect(await read(DISCONNECTED)).toBe(404);
  expect(await read(CONNECTED)).toBe(200);
  await waitUntil('the deletion', async () => (await prisma.repository.count()) === 1, 30_000);
  expect(await prisma.review.findUnique({ where: { id: 'review-expired' } })).toBeNull();
  const logs = await kubectl('logs', '-l', 'app=api', '--tail=-1');
  expect(logs).toContain('Deleted the data of 1 expired repositories.');
  expect(await reviewsOf([kept])).toMatchObject([{ status: 'completed' }]);
  // Only the sign-in from above. Nobody else is still signed in.
  expect(await prisma.session.count()).toBe(1);
  expect(await kubectl('get', 'secrets', '-o', 'name')).not.toContain('slopslap-restore');

  // The backup does not know this pull request. The regular check finds it without an event (ADR 0022), and an event
  // about it adds nothing. The new review must find the summary that is already on GitHub.
  await waitUntil('the regular check', async () => (await reviewsOf([lost])).length > 0, 120_000);
  expect(await deliver(lost, 'reopened')).toBe(200);
  await expectOneResultEach([lost]);
});

it('nothing restarted by itself', async () => {
  const counts = await kubectl('get', 'pods', '-l', 'app in (api, web, worker)', '-o', 'jsonpath={.items[*].status.containerStatuses[*].restartCount}');
  expect(counts.replaceAll(' ', '')).toMatch(/^0+$/);
});
