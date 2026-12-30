import 'reflect-metadata';
import type { INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  cancelReviews,
  GitHubApp,
  GitHubRejectedError,
  GitHubUnavailableError,
  JsonLogger,
  PrismaService,
  traceStep,
} from '@slopslap/backend';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CANDIDATE_PROMPT_VERSION } from '../src/pipeline/candidate-prompt.js';
import { VERDICT_PROMPT_VERSION } from '../src/pipeline/verdict-prompt.js';
import { ReviewExecution } from '../src/reviews/review-execution.js';
import { ReviewProcessor } from '../src/reviews/review-processor.js';
import { WorkerModule } from '../src/worker.module.js';
import { type ChangeFixture, compareFixture, openFixture } from './fixtures/changes.js';

/** Every text that comes from the repository, a person, or a model has "MARKER" in it. */
import { isCheck, REAL } from './fixtures/scripted-model.js';

const fixture: ChangeFixture = {
  id: 'markers',
  files: {
    'src/MARKER-path.ts': "import { rule } from './rule.js';\n// MARKER-diff\nexport const password = 'MARKER-credential';\n",
    'src/rule.ts': 'export const rule = 1; // MARKER-source\n',
  },
  changed: ['src/MARKER-path.ts'],
};
const line = { path: 'src/MARKER-path.ts', startLine: 2, endLine: 2 };
const evidence = [{ ...line, observation: 'MARKER-evidence' }];
const defect = {
  location: line,
  category: 'logic',
  severity: 'high',
  claim: 'MARKER-claim',
  trigger: 'MARKER-trigger',
  evidence,
  consequence: 'MARKER-consequence',
  requirement: null,
  openQuestion: null,
};
const answers = {
  find: { defects: [defect], advisories: [] },
  check: { verdicts: [{ number: 1, ...REAL, evidence, verdict: 'valid', question: null, neededFiles: [], neededNames: [] }] },
};

let worker: INestApplicationContext;
let prisma: PrismaService;
let lines: string[];
/** What the model says next to each question. Without an entry, it answers normally. */
let failures: { find?: Response; check?: Response };
const github = {
  readPullRequest: vi.fn(),
  compare: vi.fn(),
  listFiles: vi.fn(),
  findComment: vi.fn(),
  createComment: vi.fn(),
  updateComment: vi.fn(),
  listInlineComments: vi.fn(),
  createInlineComment: vi.fn(),
};
let reviewId: string;
let printed: { mock: { calls: unknown[][] } }[];
let generation = 0;

beforeAll(async () => {
  lines = [];
  const module = Test.createTestingModule({ imports: [WorkerModule] })
    .setLogger(new JsonLogger('worker', (text) => lines.push(text)))
    .overrideProvider(GitHubApp)
    .useValue(github);
  worker = await (await module.compile()).init();
  prisma = worker.get(PrismaService);
});
afterAll(() => worker.close());

beforeEach(async () => {
  failures = {};
  github.readPullRequest.mockResolvedValue({ headSha: 'a', baseSha: 'main-tip', isEligible: true });
  github.compare.mockResolvedValue({ baseSha: 'fork-point', headSha: 'a', files: compareFixture(fixture) });
  github.listFiles.mockResolvedValue(openFixture(fixture));
  github.findComment.mockResolvedValue(null);
  github.createComment.mockResolvedValue('1000');
  github.updateComment.mockResolvedValue(true);
  github.listInlineComments.mockResolvedValue([]);
  github.createInlineComment.mockResolvedValue('2000');
  vi.stubGlobal('fetch', async (input: Request | string, init?: RequestInit) => {
    const request = new Request(input, init);
    if (request.url.endsWith('/endpoints/zdr')) {
      return Response.json({ data: [{ model_id: 'lab/model', tag: 'cloud', safety_retention: false }] });
    }
    const kind = isCheck(JSON.parse(await request.text()).messages[1].content) ? 'check' : 'find';
    const failure = failures[kind];
    if (failure) return failure;
    return Response.json({
      id: `gen-trace-${++generation}`,
      object: 'chat.completion',
      created: 1,
      model: 'lab/model',
      system_fingerprint: null,
      choices: [
        { index: 0, finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(answers[kind]) } },
      ],
      usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120, cost: 0.01 },
    });
  });
  await prisma.repository.deleteMany();
  const repository = { create: { githubId: '1', installationId: '555', owner: 'acme', name: 'repo-1' } };
  const dispatchedAt = new Date(Date.now() - 4000);
  ({ id: reviewId } = await prisma.review.create({
    data: {
      headSha: 'a',
      requestId: 'request-1',
      pullRequest: { create: { number: 7, repository } },
      outboxEntry: { create: { dispatchedAt } },
    },
  }));
  lines = [];
  printed = (['stdout', 'stderr'] as const).map((stream) => vi.spyOn(process[stream], 'write'));
});
afterEach(async () => {
  // NFR-OBS-004, after every kind of ending.
  const output = JSON.stringify(printed.map(({ mock }) => mock.calls));
  const saved = JSON.stringify(await prisma.traceEvent.findMany());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  expect(lines.length).toBeGreaterThan(0);
  expect(lines.join('') + saved + output).not.toContain('MARKER');
});

const execute = () => worker.get(ReviewExecution).execute(reviewId);
async function steps(attempt?: number) {
  const trace = await prisma.traceEvent.findMany({ where: { reviewId, attempt }, orderBy: { finishedAt: 'asc' } });
  return trace.map(({ operation, outcome, category }) => [operation, outcome, ...(category ? [category] : [])].join(' '));
}

describe('NFR-OBS-001: trace a review', () => {
  it('records every step of a review that succeeds', async () => {
    await execute();

    expect(await steps()).toEqual([
      'queue succeeded',
      'context succeeded',
      // One for each look at the change.
      'candidates succeeded',
      'candidates succeeded',
      'candidates succeeded',
      'verification succeeded',
      'summary succeeded',
      'inlineComments succeeded',
      'attempt succeeded',
    ]);
    const waiting = await prisma.traceEvent.findFirstOrThrow({ where: { operation: 'queue' } });
    expect(waiting.finishedAt.getTime() - waiting.startedAt.getTime()).toBeGreaterThanOrEqual(4000);
    // The log has the same steps, connected to the request that started the review.
    const events = lines.map((text) => JSON.parse(text)).filter(({ reviewId: id }) => id === reviewId);
    expect(events).toHaveLength(9);
    const usage = await prisma.inferenceUsage.findMany({ where: { reviewId }, orderBy: { createdAt: 'asc' } });
    expect(usage.map(({ stage, promptVersion }) => [stage, promptVersion])).toEqual([
      ['candidates', CANDIDATE_PROMPT_VERSION],
      ['candidates', CANDIDATE_PROMPT_VERSION],
      ['candidates', CANDIDATE_PROMPT_VERSION],
      ['verification', VERDICT_PROMPT_VERSION],
    ]);
    for (const event of events) expect(event).toMatchObject({ requestId: 'request-1', attempt: 1, service: 'worker' });
  });

  it('shows which step failed and why, and both attempts under one review', async () => {
    failures = { check: Response.json({ error: { code: 503, message: 'MARKER-provider' } }, { status: 503 }) };
    await expect(execute()).rejects.toThrow();
    expect((await steps(1)).slice(2)).toEqual([
      'candidates succeeded',
      'candidates succeeded',
      'candidates succeeded',
      'verification failed inferenceUnavailable',
      'attempt failed inferenceUnavailable',
    ]);

    failures = {};
    await prisma.outboxEntry.updateMany({ data: { dispatchedAt: new Date() } });
    await execute();
    expect((await steps(2)).slice(2)).toEqual([
      'verification succeeded',
      'summary succeeded',
      'inlineComments succeeded',
      'attempt succeeded',
    ]);
    expect(await prisma.review.findFirst()).toMatchObject({ status: 'completed', attempts: 2 });
  });

  it.each<[string, { answer?: string; status?: number }, string]>([
    ['an answer in the wrong form', { answer: 'MARKER-answer' }, 'candidates failed unusable'],
    ['a refused request', { status: 401 }, 'candidates failed rejected'],
    ['no private route', { status: 404 }, 'candidates failed unroutable'],
  ])('NFR-OBS-003: tells %s from a review without findings', async (_, { answer, status }, expected) => {
    failures.find = answer
      ? Response.json({
          id: `gen-trace-${++generation}`,
          object: 'chat.completion',
          created: 1,
          model: 'lab/model',
          system_fingerprint: null,
          choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: answer } }],
        })
      : Response.json({ error: { code: status, message: 'MARKER-provider' } }, { status });
    await execute();

    expect(await steps()).toContain(expected);
    const events = await prisma.auditEvent.findMany({ where: { reviewId } });
    const isBlocked = expected.endsWith('unroutable');
    expect(events).toMatchObject(isBlocked ? [{ action: 'infer', outcome: 'denied', actorId: null }] : []);
  });

  it.each([
    ['the change cannot be read', 'compare', new GitHubUnavailableError('MARKER'), 'context failed githubUnavailable'],
    ['the summary is refused', 'createComment', new GitHubRejectedError('MARKER'), 'summary failed githubRejected'],
    ['an inline comment fails', 'createInlineComment', new Error('MARKER'), 'inlineComments failed unexpected'],
  ] as const)('NFR-OBS-003: names the step if %s', async (_, method, error, expected) => {
    github[method].mockRejectedValue(error);
    // As the queue runs it, which logs the error as well.
    await expect(worker.get(ReviewProcessor).process({ id: reviewId } as never)).rejects.toThrow('did not finish');

    const trace = await steps();
    expect(trace.slice(-2)).toEqual([expected, expected.replace(/^\w+/, 'attempt')]);
  });

  it('records a cancelled review as cancelled, not as failed', async () => {
    github.compare.mockImplementation(async () => {
      await cancelReviews(prisma, { id: reviewId });
      return { baseSha: 'fork-point', headSha: 'a', files: compareFixture(fixture) };
    });
    await execute().catch(() => {});

    expect((await steps()).at(-1)).toBe('attempt cancelled');
  });

  it('records a step that was stopped as cancelled, whatever its error says', async () => {
    const abort = new AbortController();
    const work = async () => {
      abort.abort();
      throw new GitHubUnavailableError('MARKER');
    };
    const step = { reviewId, attempt: 1, operation: 'context' } as const;
    await expect(traceStep(prisma, step, abort.signal, work)).rejects.toThrow();

    expect(await steps()).toEqual(['context cancelled']);
  });

  it('finishes the review even if the trace cannot be saved', async () => {
    vi.spyOn(prisma.traceEvent, 'create').mockRejectedValue(new Error('MARKER'));
    await execute();

    expect(await prisma.review.findFirst()).toMatchObject({ status: 'completed' });
  });
});
