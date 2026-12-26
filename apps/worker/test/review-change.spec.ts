import { cancelReviews, type PrismaClient, PrismaService, type Review } from '@slopslap/backend';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ReviewInput } from '../src/context/review-input.js';
import {
  type Question,
  TransientInferenceError,
  UnusableAnswerError,
  type Usage,
} from '../src/inference/inference-client.js';
import { loadConfig } from '../src/config/config.js';
import { reviewChange } from '../src/reviews/review-change.js';
import { ReviewCheckpoints } from '../src/reviews/review-checkpoints.js';

const line = (path: string) => ({ path, startLine: 1, endLine: 1 });
const defect = (path: string, claim: string) => ({
  location: line(path),
  category: 'logic',
  severity: 'high',
  claim,
  trigger: 'Always.',
  evidence: [{ ...line(path), observation: 'Shows it.' }],
  consequence: 'It fails.',
  requirement: null,
  openQuestion: null,
});
const advisory = (path: string, claim: string) => {
  const { severity, trigger, requirement, ...finding } = defect(path, claim);
  return { ...finding, category: 'dead-code' };
};
const verdict = (path: string, name: string) => ({
  verdict: name,
  evidence: [{ ...line(path), observation: 'Decides it.' }],
  question: name === 'uncertain' ? 'Is it reached?' : null,
  neededFiles: name === 'uncertain' ? ['more.ts'] : [],
});

/** Independent changed files, each in its own bundle. */
function inputOf(paths: string[], baseSha = 'base'): ReviewInput {
  return {
    baseSha,
    headSha: 'head',
    bundles: paths.map((path) => ({
      files: [{ path, status: 'added', patch: `@@ -0,0 +1 @@\n+${path}` }],
      related: [],
      available: ['more.ts'],
    })),
    sources: new Map(),
    gaps: [],
    readAvailable: async () => 'more();\n',
  };
}

let prisma: PrismaClient;
let review: Review;
/** Every request, as "find a.ts" or "check <claim>". */
let asked: string[];
/** What the model says to a request. A list is used up in order. */
let answers: Record<string, object | Error | (object | Error)[]>;

beforeAll(() => {
  prisma = new PrismaService(loadConfig(process.env));
});
afterAll(() => prisma.$disconnect());

beforeEach(async () => {
  asked = [];
  answers = {};
  await prisma.repository.deleteMany();
  review = await prisma.review.create({
    data: {
      headSha: 'head',
      status: 'running',
      attempts: 1,
      pullRequest: {
        create: {
          number: 7,
          repository: { create: { githubId: '1', installationId: '555', owner: 'acme', name: 'repo-1' } },
        },
      },
    },
  });
});

const usageOf = (generationId: string): Usage => ({
  generationId,
  requestedModel: 'lab/model',
  model: 'lab/model-2026',
  provider: 'Private Cloud',
  inputTokens: 100,
  outputTokens: null,
  cost: 0.0000001,
  durationMs: 5,
});

const client = {
  async ask<T>({ content, answer }: Question<T>) {
    const claim = /"claim":"([^"]+)"/.exec(content)?.[1];
    const request = claim ? `check ${claim}` : `find ${/Diff of "([^"]+)"/.exec(content)![1]}`;
    asked.push(request);
    const scripted = answers[request];
    const next = Array.isArray(scripted) ? scripted.shift() : scripted;
    if (!next) throw new Error(`Unexpected request: ${request}`);
    if (next instanceof Error) throw next;
    return { answer: answer.parse(next), usage: usageOf(`${review.id}-${asked.length}`) };
  },
};

const start = (input: ReviewInput, attempts = 1, signal = new AbortController().signal) =>
  reviewChange(input, 'lab/model', client, new ReviewCheckpoints(prisma, { id: review.id, attempts }), signal);
/** Let another attempt take over, as after a retry. */
const takeOver = (attempts: number) => prisma.review.updateMany({ data: { status: 'running', attempts } });
const findings = () => prisma.finding.findMany({ orderBy: [{ bundle: { createdAt: 'asc' } }, { position: 'asc' }] });

describe('BR-04: save the outcome of every claim', () => {
  it('keeps defects, advisories, and open questions apart', async () => {
    answers = {
      'find a.ts': { defects: [defect('a.ts', 'D1'), defect('a.ts', 'D2'), defect('a.ts', 'D3')], advisories: [advisory('a.ts', 'A1')] },
      'check D1': verdict('a.ts', 'valid'),
      'check D2': verdict('a.ts', 'invalid'),
      'check D3': [verdict('a.ts', 'uncertain'), verdict('more.ts', 'uncertain')],
      'check A1': verdict('a.ts', 'valid'),
    };
    expect(await start(inputOf(['a.ts']))).toEqual([]);

    expect(await findings()).toMatchObject([
      { kind: 'defect', candidate: { claim: 'D1', severity: 'high' }, outcome: 'valid', assessments: 1, question: null },
      { kind: 'defect', candidate: { claim: 'D2' }, outcome: 'invalid', assessments: 1 },
      { kind: 'defect', candidate: { claim: 'D3' }, outcome: 'unresolved', assessments: 2, question: 'Is it reached?' },
      { kind: 'advisory', candidate: { claim: 'A1' }, outcome: 'valid', assessments: 1 },
    ]);
    expect(await prisma.reviewedBundle.findMany()).toMatchObject([
      { paths: ['a.ts'], gaps: [], unsupported: 0, promptVersion: 'candidates-1' },
    ]);
  });

  it('stores text that PostgreSQL would reject', async () => {
    answers = {
      'find a.ts': { defects: [defect('a.ts', 'D\0\ud800')], advisories: [] },
      'check D\ufffd': { ...verdict('a.ts', 'uncertain'), neededFiles: [], question: 'Q\0?' },
    };
    await start(inputOf(['a.ts']));

    expect(await findings()).toMatchObject([{ candidate: { claim: 'D\ufffd' }, question: 'Q?' }]);
  });
});

describe('NFR-REL-006: resume failed work without repeating the rest', () => {
  const timeout = new TransientInferenceError('Timeout');

  it('asks again only about the bundle and the claim that failed', async () => {
    answers = {
      'find a.ts': { defects: [defect('a.ts', 'D1'), defect('a.ts', 'D2')], advisories: [] },
      'find b.ts': timeout,
      'find c.ts': { defects: [], advisories: [] },
      'check D1': verdict('a.ts', 'valid'),
      'check D2': timeout,
    };
    const input = inputOf(['a.ts', 'b.ts', 'c.ts']);
    expect(await start(input)).toEqual([
      { bundle: input.bundles[0], error: timeout },
      { bundle: input.bundles[1], error: timeout },
    ]);

    asked = [];
    answers = { 'find b.ts': { defects: [], advisories: [] }, 'check D2': verdict('a.ts', 'invalid') };
    await takeOver(2);
    expect(await start(input, 2)).toEqual([]);

    expect(asked.sort()).toEqual(['check D2', 'find b.ts']);
    expect((await findings()).map(({ outcome }) => outcome)).toEqual(['valid', 'invalid']);
    expect(await prisma.reviewedBundle.count()).toBe(3);
  });

  it('FR-VERIFY-002: does not grant a third assessment after an interruption', async () => {
    answers = {
      'find a.ts': { defects: [defect('a.ts', 'D1')], advisories: [] },
      'check D1': verdict('a.ts', 'uncertain'),
    };
    const input = inputOf(['a.ts']);
    // The worker stops while it reads the next file.
    const crash = { ...input, readAvailable: () => Promise.reject(new Error('Stopped')) };
    await expect(start(crash)).rejects.toThrow('Stopped');
    expect(await findings()).toMatchObject([{ outcome: null, assessments: 1 }]);

    await takeOver(2);
    await start(input, 2);

    expect(asked).toEqual(['find a.ts', 'check D1', 'check D1']);
    expect(await findings()).toMatchObject([{ outcome: 'unresolved', assessments: 2 }]);
    await start(input, 2);
    expect(asked).toHaveLength(3);
  });

  it('starts again when the base of the pull request moved, but keeps the usage', async () => {
    answers = { 'find a.ts': { defects: [], advisories: [] } };
    await start(inputOf(['a.ts']));
    await start(inputOf(['a.ts'], 'new-base'));

    expect(asked).toHaveLength(2);
    expect(await prisma.reviewedBundle.count()).toBe(1);
    expect(await prisma.inferenceUsage.count()).toBe(2);
  });
});

describe('NFR-REL-007: accept results only from the worker that holds the review', () => {
  it.each([
    ['given to another worker', () => takeOver(2)],
    ['cancelled', () => cancelReviews(prisma, { id: review.id })],
  ])('saves no result after the review was %s, but counts the answer', async (_, interrupt) => {
    const losing = {
      async ask<T>(question: Question<T>) {
        await interrupt();
        return client.ask(question);
      },
    };
    answers = { 'find a.ts': { defects: [defect('a.ts', 'D1')], advisories: [] } };
    const checkpoints = new ReviewCheckpoints(prisma, { id: review.id, attempts: 1 });
    const { signal } = new AbortController();
    await expect(reviewChange(inputOf(['a.ts']), 'lab/model', losing, checkpoints, signal)).rejects.toThrow(
      'cancelled or given to another worker',
    );

    expect(await prisma.reviewedBundle.count()).toBe(0);
    expect(await prisma.inferenceUsage.count()).toBe(1);
  });

  it('extends its claim with every result', async () => {
    answers = { 'find a.ts': { defects: [], advisories: [] } };
    await start(inputOf(['a.ts']));

    const { leaseExpiresAt } = await prisma.review.findFirstOrThrow();
    expect(leaseExpiresAt!.getTime()).toBeGreaterThan(Date.now() + 50_000);
  });
});

describe('FR-EVAL-001: record what each answer used', () => {
  it('records attempt and stage, and does not turn missing values into zero', async () => {
    answers = {
      'find a.ts': { defects: [defect('a.ts', 'D1')], advisories: [] },
      'check D1': verdict('a.ts', 'valid'),
    };
    await start(inputOf(['a.ts']));

    const usage = await prisma.inferenceUsage.findMany({ orderBy: { createdAt: 'asc' } });
    expect(usage).toMatchObject([
      { stage: 'candidates', attempt: 1, inputTokens: 100, outputTokens: null, provider: 'Private Cloud' },
      { stage: 'verification', attempt: 1 },
    ]);
    expect(usage[0]!.cost!.toString()).toBe('1e-7');
  });

  it('counts an unusable answer, and counts the same answer once', async () => {
    const unusable = new UnusableAnswerError(usageOf('gen-1'));
    answers = { 'find a.ts': unusable };
    const input = inputOf(['a.ts']);
    expect(await start(input)).toEqual([{ bundle: input.bundles[0], error: unusable }]);
    await start(input);

    expect(await prisma.inferenceUsage.findMany()).toMatchObject([{ generationId: 'gen-1' }]);
  });
});

describe('cancellation', () => {
  it('asks nothing more after the signal', async () => {
    await expect(start(inputOf(['a.ts']), 1, AbortSignal.abort())).rejects.toThrow('aborted');

    expect(asked).toEqual([]);
  });
});

it('FR-REPO-004: deletes findings and usage together with the repository', async () => {
  answers = {
    'find a.ts': { defects: [defect('a.ts', 'D1')], advisories: [] },
    'check D1': verdict('a.ts', 'valid'),
  };
  await start(inputOf(['a.ts']));
  expect(await prisma.finding.count()).toBe(1);
  await prisma.repository.deleteMany();

  expect([await prisma.finding.count(), await prisma.inferenceUsage.count()]).toEqual([0, 0]);
});
