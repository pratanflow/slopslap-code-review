import { type Finding, GitHubApp, type InstalledRepository, PrismaService } from '@slopslap/backend';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { loadConfig, type WorkerConfig } from '../src/config/config.js';
import { ReviewInputReader } from '../src/context/review-input-reader.js';
import { InlinePublisher } from '../src/reports/inline-publisher.js';
import { SUMMARY_MARKER } from '../src/reports/summary.js';
import { SummaryPublisher } from '../src/reports/summary-publisher.js';
import { ReviewExecution } from '../src/reviews/review-execution.js';
import { ReviewRunner } from '../src/reviews/review-runner.js';

interface Comment {
  id: number;
  html_url: string;
  body: string;
  path?: string;
  line?: number | null;
}
interface Published {
  summaries: Comment[];
  inlineComments: Comment[];
}

const MAX_RUNS = 5;
const realFetch = globalThis.fetch;

let config: WorkerConfig;
let prisma: PrismaService;
let github: GitHubApp;
let repository: InstalledRepository;
let number: number;
let headSha: string;
let reviewId: string;
let before: Published;
/** Comments that this check created or changed on GitHub, such as "POST /repositories/1/issues/7/comments". */
let writes: string[] = [];
/** The kinds of new comments whose answer was already dropped once. */
const lost = new Set<string>();

beforeAll(async () => {
  const target = /^([\w.-]+)\/([\w.-]+)#(\d+)$/.exec(process.env.TEST_PULL_REQUEST ?? '');
  if (!target) throw new Error('Set TEST_PULL_REQUEST to a pull request for tests, such as owner/name#7.');
  config = loadConfig(process.env);
  prisma = new PrismaService(config);
  github = new GitHubApp(config);
  number = Number(target[3]);

  // GitHub receives every request. Only the first answer to each kind of new comment is dropped, like in a timeout.
  globalThis.fetch = async (input, init) => {
    const response = await realFetch(input, init);
    const { hostname, pathname } = new URL(input instanceof Request ? input.url : input);
    const method = init?.method ?? 'GET';
    if (hostname !== 'api.github.com' || !pathname.includes('/comments') || method === 'GET') return response;
    if (response.ok) writes.push(`${method} ${pathname}`);
    if (method === 'POST' && response.status === 201 && !lost.has(pathname)) {
      lost.add(pathname);
      throw new TypeError('The check dropped this answer.');
    }
    return response;
  };

  const found = await github.findRepository(target[1]!, target[2]!);
  if (!found) throw new Error('The GitHub App is not installed on this repository.');
  repository = found;
  const current = await github.readPullRequest(repository, number);
  if (!current.isEligible) throw new Error('The pull request must be open and not a draft.');
  headSha = current.headSha;
  before = await readPublished();
}, 60_000);

afterAll(async () => {
  globalThis.fetch = realFetch;
  await prisma?.$disconnect();
});

/** Read from GitHub what people see, without the code that the worker uses to find its comments. */
async function readPublished(): Promise<Published> {
  const client = await github.openRepository(repository.installationId, { repository_ids: [Number(repository.githubId)] });
  const base = `/repositories/${repository.githubId}`;
  const [comments, inlineComments] = await Promise.all([
    client!.list<Comment>(`${base}/issues/${number}/comments`),
    client!.list<Comment>(`${base}/pulls/${number}/comments`),
  ]);
  return {
    summaries: comments.filter(({ body }) => body.startsWith(SUMMARY_MARKER)),
    inlineComments: inlineComments.filter(({ body }) => body.startsWith('<!-- slopslap:inline ')),
  };
}

/** Run a review like a worker that was just started. */
function execute(id: string): Promise<void> {
  const app = new GitHubApp(config);
  return new ReviewExecution(
    prisma,
    app,
    new ReviewInputReader(app),
    new ReviewRunner(config, prisma),
    new SummaryPublisher(prisma, app, config),
    new InlinePublisher(prisma, app),
  ).execute(id);
}

/** Run a review again after each failure, with the same delays as in production. Return the number of runs. */
async function executeUntilDone(id: string): Promise<number> {
  for (let runs = 1; ; runs++) {
    const error = await execute(id).then(() => undefined, (cause: unknown) => cause);
    const { status } = await prisma.review.findUniqueOrThrow({ where: { id } });
    if (status !== 'queued') {
      if (error) throw error;
      return runs;
    }
    if (runs === MAX_RUNS) throw new Error('The review did not end.', { cause: error });
    const { dispatchAt } = await prisma.outboxEntry.findUniqueOrThrow({ where: { reviewId: id } });
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, dispatchAt.getTime() - Date.now())));
  }
}

async function createReview(sha: string): Promise<string> {
  const { permissions: _, ...connection } = repository;
  const saved = await prisma.repository.upsert({
    where: { githubId: repository.githubId },
    update: {},
    create: connection,
  });
  const pullRequest = await prisma.pullRequest.upsert({
    where: { repositoryId_number: { repositoryId: saved.id, number } },
    update: {},
    create: { repositoryId: saved.id, number },
  });
  return (await prisma.review.create({ data: { headSha: sha, pullRequestId: pullRequest.id } })).id;
}

const isSevere = ({ kind, outcome, candidate }: Finding) =>
  kind === 'defect' &&
  outcome === 'valid' &&
  ['critical', 'high'].includes((candidate as { severity: string }).severity);

/** Ask OpenRouter what it charged. The record appears a few seconds after the answer. */
async function readCharge(id: string): Promise<number> {
  for (let attempt = 1; ; attempt++) {
    const response = await realFetch(`https://openrouter.ai/api/v1/generation?id=${encodeURIComponent(id)}`, {
      headers: { authorization: `Bearer ${config.ai!.openRouterApiKey}` },
    });
    if (response.ok) return ((await response.json()) as { data: { total_cost: number } }).data.total_cost;
    if (attempt === 10) throw new Error(`OpenRouter has no record of a request (HTTP ${response.status}).`);
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
}

it('FR-REPORT-001, FR-REPORT-002: publishes the current revision once, even if answers are lost', async () => {
  reviewId = await createReview(headSha);
  const runs = await executeUntilDone(reviewId);

  const review = await prisma.review.findUniqueOrThrow({ where: { id: reviewId } });
  const findings = await prisma.finding.findMany({ orderBy: { position: 'asc' } });
  const usage = await prisma.inferenceUsage.findMany();
  const charges = await Promise.all(usage.map(({ generationId }) => readCharge(generationId)));
  const published = await readPublished();
  const known = new Set(before.inlineComments.map(({ id }) => id));
  // Printed before the checks, because it is needed most if one of them fails.
  console.log(
    JSON.stringify(
      {
        checkedAt: new Date().toISOString(),
        pullRequest: process.env.TEST_PULL_REQUEST,
        headSha,
        model: config.ai!.reviewModel,
        status: review.status,
        files: `${review.filesReviewed} of ${review.filesTotal}`,
        gaps: review.gaps,
        runs,
        lostAnswers: [...lost],
        summaries: published.summaries.map(({ id, html_url: url }) => ({
          id,
          url,
          existedBefore: before.summaries.some((comment) => comment.id === id),
        })),
        inlineComments: published.inlineComments.map(({ id, html_url: url, path, line }) => ({
          id,
          url,
          path,
          line,
          existedBefore: known.has(id),
        })),
        findings: findings.map(({ kind, outcome, candidate, inlineCommentId }) => {
          const { location, claim, severity } = candidate as { location: object; claim: string; severity?: string };
          return { kind, severity, outcome, location, claim, inlineCommentId };
        }),
        requestsToModel: usage.length,
        cost: usage.reduce((sum, { cost }) => sum + (cost?.toNumber() ?? 0), 0),
        writes,
      },
      null,
      1,
    ),
  );

  expect(review).toMatchObject({ status: 'completed', publishedAt: expect.any(Date) });
  expect(published.summaries).toHaveLength(1);
  if (before.summaries[0]) expect(published.summaries[0]!.id).toBe(before.summaries[0].id);
  const { body } = published.summaries[0]!;
  const defects = findings.filter(({ kind, outcome }) => kind === 'defect' && outcome === 'valid').length;
  expect(body).toContain(headSha);
  expect(body).toContain(`**${defects} confirmed defect`);

  // Every inline comment is either from an earlier run or belongs to one severe defect.
  const severe = findings.filter(isSevere);
  const used = new Set(findings.flatMap(({ inlineCommentId }) => inlineCommentId ?? []));
  expect(findings.filter((finding) => finding.inlineCommentId && !isSevere(finding))).toEqual([]);
  expect(published.inlineComments.filter(({ id }) => !known.has(id) && !used.has(String(id)))).toEqual([]);
  expect(published.inlineComments.length).toBeGreaterThanOrEqual(before.inlineComments.length);
  expect(severe.length, 'The model rated no defect as severe, so no inline comment was checked. Try again.').toBeGreaterThan(0);
  expect(used.size).toBeGreaterThan(0);

  for (const [i, { cost }] of usage.entries()) expect(cost?.toNumber()).toBeCloseTo(charges[i]!, 6);
});

it('NFR-REL-003: publishes the same result again without new comments', async () => {
  const published = await readPublished();
  // Forget the comments, as if the worker had stopped before it could save their IDs.
  await prisma.pullRequest.updateMany({ data: { summaryCommentId: null } });
  await prisma.finding.updateMany({ data: { inlineCommentId: null } });
  await prisma.review.update({ where: { id: reviewId }, data: { status: 'queued' } });
  const questions = await prisma.inferenceUsage.count();
  writes = [];
  await executeUntilDone(reviewId);

  const ids = ({ summaries, inlineComments }: Published) => [...summaries, ...inlineComments].map(({ id }) => id);
  expect(ids(await readPublished())).toEqual(ids(published));
  expect(writes.filter((write) => write.startsWith('POST'))).toEqual([]);
  expect(await prisma.inferenceUsage.count()).toBe(questions);
});

it('FR-PR-003: publishes nothing for an outdated revision', async () => {
  const client = await github.openRepository(repository.installationId, { repository_ids: [Number(repository.githubId)] });
  const commits = await client!.list<{ sha: string }>(`/repositories/${repository.githubId}/pulls/${number}/commits`);
  const { baseSha } = await github.readPullRequest(repository, number);
  const outdated = commits.at(-2)?.sha ?? baseSha;
  writes = [];
  const id = await createReview(outdated);
  await execute(id);

  expect(await prisma.review.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'cancelled', attempts: 0 });
  expect(writes).toEqual([]);
  expect((await readPublished()).summaries[0]!.body).toContain(headSha);
  console.log(JSON.stringify({ outdatedRevision: outdated, result: 'cancelled, nothing written' }));
});
