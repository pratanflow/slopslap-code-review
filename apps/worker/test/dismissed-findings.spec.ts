import 'reflect-metadata';
import { type INestApplicationContext, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { GitHubApp, PrismaService } from '@slopslap/backend';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { SummaryUpdates } from '../src/reports/summary-updates.js';
import { ReviewExecution } from '../src/reviews/review-execution.js';
import { WorkerModule } from '../src/worker.module.js';
import { type ChangeFixture, compareFixture, openFixture } from './fixtures/changes.js';
import { answerClaims, isCheck } from './fixtures/scripted-model.js';

/** page.ts calls pay.ts, which has the defect. Nothing depends on tool.ts. */
const files = {
  'src/pay.ts': 'export function average(total: number, count: number) {\n  return total / count;\n}\n',
  'src/page.ts': "import { average } from './pay.js';\n\nexport const page = (count: number) => average(100, count);\n",
  'src/tool.ts': 'export const tool = 1;\n',
};
const revisions: Record<string, ChangeFixture> = {
  first: { id: 'first', files, changed: ['src/pay.ts', 'src/tool.ts'] },
  'unrelated-edit': {
    id: 'unrelated-edit',
    files: { ...files, 'src/tool.ts': 'export const tool = 2;\n' },
    changed: ['src/pay.ts', 'src/tool.ts'],
  },
  'changed-caller': {
    id: 'changed-caller',
    files: { ...files, 'src/page.ts': "import { average } from './pay.js';\n\nexport const page = () => average(100, 0);\n" },
    changed: ['src/pay.ts', 'src/page.ts', 'src/tool.ts'],
  },
};

let worker: INestApplicationContext;
let prisma: PrismaService;
let headSha: string;
let summary: string;
let inlineComments: { id: string; [field: string]: unknown }[];
/** What the model was asked to do, in order. */
let asked: string[];
let answers = 0;

/** Finds the same defect in every review, but never with the same words. */
function answerAsModel(content: string) {
  const line = { path: 'src/pay.ts', startLine: 2, endLine: 2 };
  const evidence = [{ ...line, observation: 'Divides by count.' }];
  if (content.includes('=== New claim ===')) {
    asked.push('compare');
    return { same: 1, isCertain: true };
  }
  if (isCheck(content)) {
    asked.push('check');
    return answerClaims(content, () => ({ evidence, verdict: 'valid', question: null, neededFiles: [] }));
  }
  asked.push('find');
  const defect = {
    location: line,
    category: 'edge-case',
    severity: 'high',
    claim: `Divides by zero, seen in ${headSha}.`,
    trigger: 'count is 0.',
    evidence,
    consequence: 'The average is not a number.',
    requirement: null,
    openQuestion: null,
  };
  return { defects: content.includes('Diff of "src/pay.ts"') ? [defect] : [], advisories: [] };
}

beforeAll(async () => {
  Logger.overrideLogger(false);
  const github = {
    readPullRequest: async () => ({ headSha, baseSha: 'main-tip', isEligible: true }),
    compare: async () => ({ baseSha: 'fork-point', headSha, files: compareFixture(revisions[headSha]!) }),
    listFiles: async () => openFixture(revisions[headSha]!),
    findComment: async () => null,
    createComment: async (_repository: unknown, _number: number, body: string) => {
      summary = body;
      return '1000';
    },
    updateComment: async (_repository: unknown, _id: string, body: string) => {
      summary = body;
      return true;
    },
    listInlineComments: async () => inlineComments,
    createInlineComment: async (_repository: unknown, _number: number, _headSha: string, comment: object) => {
      const id = String(2000 + inlineComments.length);
      inlineComments.push({ ...comment, id });
      return id;
    },
  };
  vi.stubGlobal('fetch', async (input: Request | string, init?: RequestInit) => {
    const request = new Request(input, init);
    if (request.url.endsWith('/endpoints/zdr')) {
      return Response.json({ data: [{ model_id: 'lab/model', tag: 'cloud', safety_retention: false }] });
    }
    const answer = answerAsModel(JSON.parse(await request.text()).messages[1].content);
    return Response.json({
      id: `gen-dismissed-${++answers}`,
      object: 'chat.completion',
      created: 1,
      model: 'lab/model',
      system_fingerprint: null,
      choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(answer) } }],
      usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120, cost: 0.01 },
    });
  });
  const module = Test.createTestingModule({ imports: [WorkerModule] });
  worker = await (await module.overrideProvider(GitHubApp).useValue(github).compile()).init();
  prisma = worker.get(PrismaService);
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await worker.close();
});

let pullRequestId: string;
beforeEach(async () => {
  inlineComments = [];
  await prisma.repository.deleteMany();
  const repository = { create: { githubId: '1', installationId: '555', owner: 'acme', name: 'repo-1' } };
  ({ id: pullRequestId } = await prisma.pullRequest.create({ data: { number: 7, repository } }));
});

/** Review a revision with a complete worker. The answer is the finding of this review. */
async function review(revision: string, trigger: 'event' | 'manual' | null = null) {
  headSha = revision;
  asked = [];
  const { id } = await prisma.review.create({ data: { headSha, pullRequestId, trigger } });
  await worker.get(ReviewExecution).execute(id);
  expect(await prisma.review.findUnique({ where: { id } })).toMatchObject({ status: 'completed' });
  return prisma.finding.findFirstOrThrow({ where: { bundle: { reviewId: id } }, include: { dismissal: true } });
}

/** Dismiss a finding like the API, and let the worker correct the summary. */
async function dismiss(findingId: string) {
  await prisma.findingDismissal.create({ data: { findingId, originId: findingId } });
  await prisma.pullRequest.updateMany({ data: { summaryDueAt: new Date() } });
  await worker.get(SummaryUpdates).run(new Date());
}

it('M09: a dismissal survives an unrelated edit, but not a changed caller', async () => {
  const first = await review('first');
  expect(summary).toContain('**1 confirmed defect** (1 high)');
  expect(inlineComments).toHaveLength(1);

  await dismiss(first.id);
  expect(summary).toContain('**0 confirmed defects**');

  const second = await review('unrelated-edit');
  expect(asked.filter((question) => question === 'compare')).toHaveLength(1);
  expect(second).toMatchObject({ outcome: 'valid', dismissal: { originId: first.id }, inlineCommentId: null });
  expect(summary).toContain('**0 confirmed defects**');
  expect(inlineComments).toHaveLength(1);

  const third = await review('changed-caller');
  expect(asked).toContain('check');
  expect(asked).not.toContain('compare');
  expect(third).toMatchObject({ outcome: 'valid', dismissal: null });
  // The comment of the first review is still there.
  expect(inlineComments).toHaveLength(1);
  expect(summary).toContain('**1 confirmed defect** (1 high)');
});

it('M09: a reversal makes the finding active again in the next review', async () => {
  const first = await review('first');
  await dismiss(first.id);
  await prisma.findingDismissal.deleteMany();

  expect(await review('unrelated-edit')).toMatchObject({ dismissal: null });
  expect(asked).not.toContain('compare');
  expect(summary).toContain('**1 confirmed defect** (1 high)');
});

it('ADR 0029: a push costs only what it touches, but a person gets a new review', async () => {
  await review('first', 'event');
  const [comment] = inlineComments;
  expect(await review('unrelated-edit', 'event')).toMatchObject({ outcome: 'valid', inlineCommentId: comment!.id });
  // The choice of further files and three looks, only for the edited file.
  expect(asked).toEqual(['find', 'find', 'find', 'find']);
  expect(inlineComments).toHaveLength(1);
  expect(summary).toContain('**1 confirmed defect** (1 high)');

  await review('unrelated-edit', 'manual');
  expect(asked).toContain('check');
});
