import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { GitHubApp, PrismaService } from '@slopslap/backend';
import { afterEach, expect, it, vi } from 'vitest';
import { ReviewExecution } from '../src/reviews/review-execution.js';
import { WorkerModule } from '../src/worker.module.js';
import { answerClaims, isCheck, isFocusedLook, isSelection } from './fixtures/scripted-model.js';
import { compareFixture, guardInAnotherFile, openFixture } from './fixtures/changes.js';

afterEach(() => vi.unstubAllGlobals());

const guardLine = { path: 'src/check.ts', startLine: 2, endLine: 2 };
const divisionLine = { path: 'src/pay.ts', startLine: 5, endLine: 5 };
const falseClaim = {
  location: divisionLine,
  category: 'edge-case',
  severity: 'high',
  claim: 'Divides by zero.',
  trigger: 'count is 0.',
  evidence: [{ ...divisionLine, observation: 'Divides by count.' }],
  consequence: 'The average is not a number.',
  requirement: null,
  openQuestion: null,
};
const refuted = {
  evidence: [{ ...guardLine, observation: 'Rejects 0.' }],
  verdict: 'invalid',
  question: null,
  neededFiles: [],
};

/** Run one review in a complete worker. Only GitHub and the network are scripted. */
async function review(isPrivate: boolean) {
  Logger.overrideLogger(false);
  const requests: any[] = [];
  vi.stubGlobal('fetch', async (input: Request | string, init?: RequestInit) => {
    const request = new Request(input, init);
    if (request.url.endsWith('/endpoints/zdr')) {
      return Response.json({ data: [{ model_id: 'lab/model', tag: 'cloud', safety_retention: !isPrivate }] });
    }
    const body = JSON.parse(await request.text());
    requests.push(body);
    const isVerification = isCheck(body.messages[1].content);
    const answer = isVerification ? answerClaims(body.messages[1].content, () => refuted) : isSelection(body.messages[1].content) ? { neededFiles: [] } : { defects: isFocusedLook(body.messages[1].content) ? [] : [falseClaim], advisories: [] };
    return Response.json({
      id: `gen-e2e-${requests.length}`,
      object: 'chat.completion',
      created: 1,
      model: 'lab/model',
      system_fingerprint: null,
      choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(answer) } }],
      usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120, cost: 0.01 },
    });
  });
  const comments: string[] = [];
  const github = {
    readPullRequest: async () => ({ headSha: 'a', baseSha: 'main-tip', isEligible: true }),
    compare: async () => ({ baseSha: 'fork-point', headSha: 'a', files: compareFixture(guardInAnotherFile) }),
    listFiles: async () => openFixture(guardInAnotherFile),
    findComment: async () => null,
    createComment: async (_repository: unknown, _number: number, body: string) => {
      comments.push(body);
      return '1000';
    },
  };
  const moduleRef = await Test.createTestingModule({ imports: [WorkerModule] })
    .overrideProvider(GitHubApp)
    .useValue(github)
    .compile();
  const worker = await moduleRef.init();
  try {
    const prisma = worker.get(PrismaService);
    await prisma.repository.deleteMany();
    const repository = { create: { githubId: '1', installationId: '555', owner: 'acme', name: 'repo-1' } };
    const { id } = await prisma.review.create({
      data: { headSha: 'a', pullRequest: { create: { number: 7, repository } } },
    });
    await worker.get(ReviewExecution).execute(id);
    const saved = await prisma.review.findUniqueOrThrow({
      where: { id },
      include: { bundles: { include: { findings: true } }, usage: true },
    });
    return { saved, requests, comments };
  } finally {
    await worker.close();
  }
}

it('M06: suppresses a claim that a guard in another file refutes', async () => {
  const { saved, requests, comments } = await review(true);

  // The choice of further files, the three looks for candidates, and the check.
  expect(requests).toHaveLength(5);
  for (const { model, provider } of requests) {
    expect(model).toBe('lab/model');
    expect(provider).toMatchObject({ zdr: true, data_collection: 'deny', only: ['cloud'] });
  }
  expect(saved).toMatchObject({ status: 'completed', filesTotal: 1, filesReviewed: 1, gaps: [] });
  expect(saved.bundles[0]!.findings).toMatchObject([{ outcome: 'invalid', assessments: 1 }]);
  expect(saved.usage).toHaveLength(5);
  expect(saved.publishedAt).not.toBeNull();
  expect(comments).toEqual([expect.stringContaining('**0 confirmed defects**')]);
  expect(comments[0]).not.toContain('Divides by zero');
});

it('NFR-SEC-006: sends no code without a private route, and discloses the gap', async () => {
  const { saved, requests, comments } = await review(false);

  expect(requests).toEqual([]);
  expect(saved).toMatchObject({
    status: 'failed',
    attempts: 1,
    gaps: [{ reason: 'review-failed', path: 'src/pay.ts', cause: 'unroutable' }],
  });
  expect(comments).toEqual([expect.stringContaining('nothing was sent')]);
});
