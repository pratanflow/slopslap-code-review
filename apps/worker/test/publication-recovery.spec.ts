import 'reflect-metadata';
import { type INestApplicationContext, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService, retryOrFail } from '@slopslap/backend';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { ReviewExecution } from '../src/reviews/review-execution.js';
import { WorkerModule } from '../src/worker.module.js';
import { compareFixture, missingGuard } from './fixtures/changes.js';
import { answerClaims, isCheck, isSecondLook } from './fixtures/scripted-model.js';

/** Which answers of GitHub to new comments get lost, although it saved the comment. */
let losesAnswer: (path: string) => boolean;
/** If set, GitHub saves a new comment but answers only when this resolves. */
let delay: Promise<void> | undefined;
let status: number;
let headers: Record<string, string>;
let summaries: any[];
let inlineComments: any[];
let questions: number;

let workers: INestApplicationContext[];
let prisma: PrismaService;
let reviewId: string;

const crash = {
  location: { path: 'src/latest.ts', startLine: 5, endLine: 5 },
  category: 'runtime-error',
  severity: 'high',
  claim: 'Throws for new customers.',
  trigger: 'orders is empty.',
  evidence: [{ path: 'src/latest.ts', startLine: 5, endLine: 5, observation: 'Reads the first order.' }],
  consequence: 'The page fails.',
  requirement: null,
  openQuestion: null,
};

function answerAsModel(content: string) {
  questions++;
  const answer = isCheck(content)
    ? answerClaims(content, () => ({ evidence: crash.evidence, verdict: 'valid', question: null, neededFiles: [] }))
    : { defects: isSecondLook(content) ? [] : [crash], advisories: [] };
  return Response.json({
    id: `gen-recovery-${questions}`,
    object: 'chat.completion',
    created: 1,
    model: 'lab/model',
    system_fingerprint: null,
    choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(answer) } }],
    usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120, cost: 0.01 },
  });
}

async function answerAsGitHub(method: string, path: string, text: string) {
  const files = Object.entries(missingGuard.files);
  const [, blob] = /\/git\/blobs\/(\d+)$/.exec(path) ?? [];
  if (path.endsWith('/access_tokens')) return Response.json({ token: 't', permissions: {} }, { status: 201 });
  if (path === '/repositories/1/pulls/7') {
    return Response.json({ state: 'open', draft: false, head: { sha: 'a' }, base: { sha: 'main-tip' } });
  }
  if (path.includes('/compare/')) {
    return Response.json({ merge_base_commit: { sha: 'fork-point' }, files: compareFixture(missingGuard) });
  }
  if (path.includes('/git/trees/')) {
    const tree = files.map(([name, code], i) => ({ path: name, type: 'blob', mode: '100644', sha: `${i}`, size: code.length }));
    return Response.json({ truncated: false, tree });
  }
  if (blob) return Response.json({ content: Buffer.from(files[Number(blob)]![1]).toString('base64') });

  const comments = path.includes('/pulls/') ? inlineComments : summaries;
  if (method === 'GET') return Response.json(comments);
  if (status !== 201) return Response.json({}, { status, headers });
  const content = JSON.parse(text);
  if (method === 'PATCH') return Response.json(Object.assign(comments[0], content));
  const author = { user: { type: 'Bot' }, performed_via_github_app: { id: 1 } };
  const comment = { ...content, id: 1000 + comments.length, start_line: null, ...author };
  comments.push(comment);
  if (losesAnswer(path)) throw new TypeError('fetch failed');
  await delay;
  return Response.json(comment, { status: 201 });
}

beforeAll(async () => {
  Logger.overrideLogger(false);
  const start = async () => (await Test.createTestingModule({ imports: [WorkerModule] }).compile()).init();
  workers = await Promise.all([start(), start()]);
  prisma = workers[0]!.get(PrismaService);
});
afterAll(() => Promise.all(workers.map((worker) => worker.close())));

beforeEach(async () => {
  losesAnswer = () => false;
  delay = undefined;
  status = 201;
  headers = {};
  summaries = [];
  inlineComments = [];
  questions = 0;
  vi.stubGlobal('fetch', async (input: Request | string, init?: RequestInit) => {
    const request = new Request(input, init);
    const { hostname, pathname } = new URL(request.url);
    const text = await request.text();
    if (hostname === 'api.github.com') return answerAsGitHub(request.method, pathname, text);
    if (pathname.endsWith('/endpoints/zdr')) {
      return Response.json({ data: [{ model_id: 'lab/model', tag: 'cloud', safety_retention: false }] });
    }
    return answerAsModel(JSON.parse(text).messages[1].content);
  });
  await prisma.repository.deleteMany();
  const repository = { create: { githubId: '1', installationId: '555', owner: 'acme', name: 'repo-1' } };
  const review = await prisma.review.create({
    data: { headSha: 'a', pullRequest: { create: { number: 7, repository } } },
  });
  reviewId = review.id;
});
afterEach(() => vi.unstubAllGlobals());

const execute = (worker: number) => workers[worker]!.get(ReviewExecution).execute(reviewId);
const review = () => prisma.review.findUniqueOrThrow({ where: { id: reviewId } });

async function expectPublishedOnce(): Promise<void> {
  expect(summaries).toHaveLength(1);
  expect(summaries[0].body).toContain('**1 confirmed defect** (1 high)');
  expect(inlineComments).toMatchObject([{ path: 'src/latest.ts', line: 5 }]);
  // One question to find the defect, and one to check it.
  // Both looks for candidates, and the check.
  expect(questions).toBe(3);
  expect(await prisma.inferenceUsage.count()).toBe(3);
  expect(await prisma.finding.findMany()).toMatchObject([{ outcome: 'valid', inlineCommentId: '1000' }]);
  expect(await prisma.pullRequest.findFirst()).toMatchObject({ summaryCommentId: '1000' });
  expect(await review()).toMatchObject({ status: 'completed', publishedAt: expect.any(Date), filesReviewed: 1 });
}

it('publishes once without an interruption', async () => {
  await execute(0);
  await expectPublishedOnce();
});

it.each([
  ['the summary', '/issues/7/comments'],
  ['an inline comment', '/pulls/7/comments'],
])('NFR-REL-003: writes %s once if the answer of GitHub is lost', async (_, target) => {
  losesAnswer = (path) => path.endsWith(target);
  await expect(execute(0)).rejects.toThrow();
  expect((await review()).status).toBe('queued');

  losesAnswer = () => false;
  await execute(1);
  await expectPublishedOnce();
});

it.each([
  ['the summary', () => summaries],
  ['an inline comment', () => inlineComments],
])('NFR-REL-007: writes everything once if a worker freezes while it writes %s', async (_, written) => {
  let wake = () => {};
  // Only the first worker waits, because the second one finds the comment and writes no new one of this kind.
  const frozen = new Promise<void>((resolve) => (wake = resolve));
  const path = written() === summaries ? 'issues' : 'pulls';
  const answer = globalThis.fetch;
  vi.stubGlobal('fetch', async (input: Request | string, init?: RequestInit) => {
    const isNew = init?.method === 'POST' && String(input).endsWith(`/${path}/7/comments`);
    delay = isNew ? frozen : undefined;
    return answer(input, init);
  });
  const first = execute(0);
  await vi.waitFor(() => expect(written()).toHaveLength(1));

  // The API takes the review back when its worker stops reporting.
  await retryOrFail(prisma, await review(), 0);
  await execute(1);
  wake();
  await first;
  await expectPublishedOnce();
});

it('NFR-REL-006: does not try again if the App may not write comments', async () => {
  status = 403;
  await expect(execute(0)).rejects.toThrow();
  expect(await review()).toMatchObject({ status: 'completed', attempts: 1, publishedAt: null });
});

it('NFR-REL-006: waits as long as GitHub asks when it limits the rate', async () => {
  status = 403;
  headers = { 'retry-after': '1800' };
  await expect(execute(0)).rejects.toThrow();

  expect((await review()).status).toBe('queued');
  const { dispatchAt } = await prisma.outboxEntry.findUniqueOrThrow({ where: { reviewId } });
  expect((dispatchAt.getTime() - Date.now()) / 1000).toBeCloseTo(1800, -1);
});
