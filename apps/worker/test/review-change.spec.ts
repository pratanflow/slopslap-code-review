import { createHash } from 'node:crypto';
import { cancelReviews, groupFindings, type PrismaClient, PrismaService, type Review } from '@slopslap/backend';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ReviewInput } from '../src/context/review-input.js';
import {
  CutOffAnswerError,
  InferenceError,
  NoPrivateRouteError,
  type Question,
  TransientInferenceError,
  UnusableAnswerError,
  type Usage,
} from '../src/inference/inference-client.js';
import { loadConfig } from '../src/config/config.js';
import { joinDuplicates, reviewChange } from '../src/reviews/review-change.js';
import { ReviewCheckpoints } from '../src/reviews/review-checkpoints.js';
import { answerClaims, isCheck, isFocusedLook, isSelection, readClaims } from './fixtures/scripted-model.js';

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
function inputOf(paths: string[], baseSha = 'base', available: string[] = []): ReviewInput {
  return {
    baseSha,
    headSha: 'head',
    bundles: paths.map((path) => ({
      files: [{ path, status: 'added', patch: `@@ -0,0 +1 @@\n+${path}` }],
      project: [],
      related: [],
      callers: [],
      available,
      nearby: [],
    })),
    sources: new Map(),
    skipped: [],
    notes: [],
    gaps: [],
    readAvailable: async () => 'more();\n',
  findName: async () => [],
  };
}

let prisma: PrismaClient;
let review: Review;
/** Every request, as "find a.ts" or "check <claim>, <claim>". */
let asked: string[];
/** What the model says to a request. Each claim has its own answer, and an error fails its whole request. A list is used up in order. */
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
  cachedInputTokens: null,
  outputTokens: null,
  cost: 0.0000001,
  durationMs: 5,
});

const client = {
  async ask<T>({ content, answer }: Question<T>) {
    // The model is only asked for files if some are available. Its choice is tested with the candidates.
    if (isSelection(content)) return { answer: answer.parse({ neededFiles: [] }), usage: usageOf('gen-selection') };
    // What the focused questions find is tested with the candidates.
    if (isFocusedLook(content)) return { answer: answer.parse({ defects: [], advisories: [] }), usage: usageOf(`${review.id}-${asked.length}-${createHash('sha256').update(content).digest('hex')}`) };
    const take = (request: string) => {
      const scripted = answers[request];
      const next = Array.isArray(scripted) ? scripted.shift() : scripted;
      if (!next) throw new Error(`Unexpected request: ${request}`);
      if (next instanceof Error) throw next;
      return next;
    };
    const find = `find ${/Diff of "([^"]+)"/.exec(content)![1]}`;
    asked.push(isCheck(content) ? `check ${readClaims(content).map(({ claim }) => claim).join(', ')}` : find);
    const next = isCheck(content) ? answerClaims(content, (claim) => take(`check ${claim}`)) : take(find);
    return { answer: answer.parse(next), usage: usageOf(`${review.id}-${asked.length}`) };
  },
};

const start = (input: ReviewInput, attempts = 1, signal = new AbortController().signal) =>
  reviewChange(input, 'lab/model', client, new ReviewCheckpoints(prisma, { ...review, attempts }), signal);
const measure = (input: ReviewInput, attempts = 1) =>
  new ReviewCheckpoints(prisma, { ...review, attempts }).measure(input);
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
    expect(await start(inputOf(['a.ts'], 'base', ['more.ts']))).toEqual([]);

    expect(await findings()).toMatchObject([
      { kind: 'defect', candidate: { claim: 'D1', severity: 'high' }, outcome: 'valid', assessments: 1, question: null },
      { kind: 'defect', candidate: { claim: 'D2' }, outcome: 'invalid', assessments: 1 },
      { kind: 'defect', candidate: { claim: 'D3' }, outcome: 'unresolved', assessments: 2, question: 'Is it reached?' },
      { kind: 'advisory', candidate: { claim: 'A1' }, outcome: 'valid', assessments: 1 },
    ]);
    expect(await prisma.reviewedBundle.findMany()).toMatchObject([
      { paths: ['a.ts'], gaps: [], unsupported: 0, promptVersion: 'candidates-7' },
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
  // One request checks eight claims, so the ninth gets its own.
  const names = Array.from({ length: 9 }, (_, i) => `D${i + 1}`);
  const nine = (path: string) => names.map((name) => defect(path, name));
  const confirmEight = (path: string) =>
    Object.fromEntries(names.slice(0, 8).map((name) => [`check ${name}`, verdict(path, 'valid')]));

  it('asks again only about the bundle and the claims whose request failed', async () => {
    answers = {
      'find a.ts': { defects: nine('a.ts'), advisories: [] },
      'find b.ts': timeout,
      'find c.ts': { defects: [], advisories: [] },
      ...confirmEight('a.ts'),
      'check D9': timeout,
    };
    const input = inputOf(['a.ts', 'b.ts', 'c.ts']);
    expect(await start(input)).toEqual([timeout, timeout]);
    expect(await measure(input)).toMatchObject({ status: 'partial', filesTotal: 3, filesReviewed: 1 });

    asked = [];
    answers = { 'find b.ts': { defects: [], advisories: [] }, 'check D9': verdict('a.ts', 'invalid') };
    await takeOver(2);
    expect(await start(input, 2)).toEqual([]);

    expect(asked.sort()).toEqual(['check D9', 'find b.ts']);
    expect((await findings()).map(({ outcome }) => outcome)).toEqual([...Array(8).fill('valid'), 'invalid']);
    expect(await prisma.reviewedBundle.count()).toBe(3);
    expect(await measure(input, 2)).toEqual({ status: 'completed', filesTotal: 3, filesReviewed: 3, gaps: [] });
  });

  it.each([
    [new NoPrivateRouteError('No route'), 'unroutable'],
    [new UnusableAnswerError(usageOf('gen-1')), 'unusable'],
    [new InferenceError('HTTP 401'), 'rejected'],
  ])('never asks again after %s', async (error, cause) => {
    answers = {
      'find a.ts': error,
      'find b.ts': { defects: nine('b.ts'), advisories: [] },
      ...confirmEight('b.ts'),
      'check D9': error,
    };
    const input = inputOf(['a.ts', 'b.ts']);
    expect(await start(input)).toEqual([]);
    await takeOver(2);
    expect(await start(input, 2)).toEqual([]);

    expect(asked).toHaveLength(4);
    // The verified findings stay, although the check of the other one is missing.
    expect(await findings()).toMatchObject([
      ...Array(8).fill({ outcome: 'valid', failure: null }),
      { outcome: null, failure: cause },
    ]);
    expect(await measure(input, 2)).toEqual({
      status: 'partial',
      filesTotal: 2,
      filesReviewed: 0,
      gaps: ['a.ts', 'b.ts'].map((path) => ({ reason: 'review-failed', path, cause })),
    });
  });

  it('FR-VERIFY-002: does not grant a third assessment after an interruption', async () => {
    answers = {
      'find a.ts': { defects: [defect('a.ts', 'D1')], advisories: [] },
      'check D1': verdict('a.ts', 'uncertain'),
    };
    const input = inputOf(['a.ts'], 'base', ['more.ts']);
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
    // Three questions about each version.
    expect(await prisma.inferenceUsage.count()).toBe(6);
  });
});

describe('NFR-REL-001 and NFR-REL-002: report and recover partial coverage', () => {
  const paths = Array.from({ length: 20 }, (_, i) => `f${i + 1}.ts`);
  const nothing = { defects: [], advisories: [] };

  it('recovers two of three failures of a 17-of-20 review without repeating the others', async () => {
    const input = inputOf(paths);
    const timeout = new TransientInferenceError('Timeout');
    answers = Object.fromEntries(paths.map((path) => [`find ${path}`, nothing]));
    for (const path of ['f3.ts', 'f9.ts', 'f20.ts']) answers[`find ${path}`] = timeout;
    await start(input);
    const failed = await measure(input);
    expect(failed).toMatchObject({ status: 'partial', filesTotal: 20, filesReviewed: 17 });
    expect(failed.gaps).toEqual(
      ['f3.ts', 'f9.ts', 'f20.ts'].map((path) => ({ reason: 'review-failed', path, cause: 'temporary' })),
    );

    asked = [];
    answers['find f3.ts'] = answers['find f20.ts'] = nothing;
    await takeOver(2);
    await start(input, 2);

    expect(asked.sort()).toEqual(['find f20.ts', 'find f3.ts', 'find f9.ts']);
    expect(await measure(input, 2)).toEqual({
      status: 'partial',
      filesTotal: 20,
      filesReviewed: 19,
      gaps: [{ reason: 'review-failed', path: 'f9.ts', cause: 'temporary' }],
    });
  });

  it('fails the review if nothing succeeded', async () => {
    answers = { 'find a.ts': new NoPrivateRouteError('No route') };
    await start(inputOf(['a.ts']));

    expect(await measure(inputOf(['a.ts']))).toMatchObject({ status: 'failed', filesTotal: 1, filesReviewed: 0 });
  });

  it.each([
    ['partial', 2, { reason: 'diff-too-large', path: 'big.ts' }],
    ['partial', 1, { reason: 'file-limit' }],
    ['completed', 1, { reason: 'no-text-diff', path: 'logo.png' }],
    ['completed', 1, { reason: 'sensitive-file', path: '.env' }],
    ['completed', 1, { reason: 'missing-dependency', path: 'a.ts', specifier: './b.js' }],
  ] as const)('is %s, with %i files in total, after the gap %j', async (status, filesTotal, gap) => {
    answers = { 'find a.ts': nothing };
    const input = { ...inputOf(['a.ts']), gaps: [gap] };
    await start(input);

    expect(await measure(input)).toEqual({ status, filesTotal, filesReviewed: 1, gaps: [gap] });
  });
});

describe('NFR-REL-002 and NFR-REL-003: recover a finished partial review', () => {
  const nothing = { defects: [], advisories: [] };
  const timeout = new TransientInferenceError('Timeout');
  const input = inputOf(['a.ts', 'b.ts', 'c.ts', 'd.ts']);

  /** Finish a partial review: a.ts is done, b.ts and c.ts failed, and one claim about d.ts is still open. */
  async function finishPartially() {
    answers = {
      'find a.ts': { defects: [defect('a.ts', 'A1')], advisories: [] },
      'check A1': verdict('a.ts', 'valid'),
      'find b.ts': timeout,
      'find c.ts': new NoPrivateRouteError('No route'),
      'find d.ts': { defects: [defect('d.ts', 'D1'), defect('d.ts', 'D2')], advisories: [] },
      'check D1': verdict('d.ts', 'invalid'),
      'check D2': new UnusableAnswerError(usageOf('gen-unusable')),
    };
    await start(input);
    await prisma.review.updateMany({ data: { status: 'partial' } });
    return prisma.review.findFirstOrThrow({ include: { bundles: { include: { findings: true } } } });
  }

  /** Request another review, and make it the one that start() and measure() use. */
  async function recover(headSha = 'head', change = input) {
    const { id: recoversId, pullRequestId } = review;
    review = await prisma.review.create({
      data: { pullRequestId, headSha, recoversId, status: 'running', attempts: 1 },
    });
    await new ReviewCheckpoints(prisma, review).reuse(recoversId, { ...change, headSha });
    asked = [];
  }
  const reviewed = () =>
    prisma.finding.findMany({ where: { bundle: { reviewId: review.id } }, orderBy: { bundle: { createdAt: 'asc' } } });

  it('repeats only what failed, and keeps the original result', async () => {
    const original = await finishPartially();
    await recover();
    answers = { 'find b.ts': nothing, 'find c.ts': nothing, 'check D2': verdict('d.ts', 'valid') };
    await start(input);

    expect(asked.sort()).toEqual(['check D2', 'find b.ts', 'find c.ts']);
    expect(await measure(input)).toEqual({ status: 'completed', filesTotal: 4, filesReviewed: 4, gaps: [] });
    expect((await reviewed()).map(({ outcome }) => outcome).sort()).toEqual(['invalid', 'valid', 'valid']);
    const bundles = await prisma.reviewedBundle.findMany({ where: { reviewId: review.id } });
    // Shows which files were not looked at again.
    expect(bundles.filter(({ reused }) => reused).map(({ paths }) => paths)).toEqual([['a.ts']]);

    expect(
      await prisma.review.findUnique({
        where: { id: original.id },
        include: { bundles: { include: { findings: true } } },
      }),
    ).toEqual(original);
    // Each review has only the usage of its own requests.
    expect(await prisma.inferenceUsage.count({ where: { reviewId: review.id } })).toBe(7);
  });

  it('repeats a bundle of which only one half was reviewed', async () => {
    const [first, second] = inputOf(['a.ts', 'b.ts']).bundles;
    const joined = { ...input, bundles: [{ ...first!, files: [...first!.files, ...second!.files] }] };
    const cutOff = (id: string) => new CutOffAnswerError(usageOf(id));
    answers = {
      'find a.ts': [cutOff('gen-1'), { defects: [defect('a.ts', 'A1')], advisories: [] }],
      'find b.ts': cutOff('gen-2'),
      'check A1': verdict('a.ts', 'valid'),
    };
    expect(await start(joined)).toEqual([]);
    expect(await measure(joined)).toEqual({
      ...{ status: 'partial', filesTotal: 2, filesReviewed: 1 },
      gaps: [{ reason: 'review-failed', path: 'b.ts', cause: 'unusable' }],
    });
    expect(await reviewed()).toMatchObject([{ outcome: 'valid' }]);
    // The answers that were cut off cost something too.
    expect(await prisma.inferenceUsage.count()).toBe(6);

    await recover('head', joined);
    answers = { 'find a.ts': nothing };
    await start(joined);
    expect(asked).toEqual(['find a.ts']);
    expect(await measure(joined)).toMatchObject({ status: 'completed', filesReviewed: 2 });
  });

  it('copies the results once, even if the recovery is retried', async () => {
    const original = await finishPartially();
    await recover();
    answers = { 'find b.ts': timeout, 'find c.ts': nothing, 'check D2': verdict('d.ts', 'valid') };
    await start(input);
    await new ReviewCheckpoints(prisma, review).reuse(original.id, input);
    asked = [];
    await start(input);

    expect(asked).toEqual(['find b.ts']);
    expect(await reviewed()).toHaveLength(3);
  });

  it('FR-FEEDBACK-001: keeps the ratings and dismissals of the findings that it takes over', async () => {
    const original = await finishPartially();
    const user = { id: 'u1', name: 'alice', email: 'alice@example.com' };
    await prisma.user.deleteMany();
    await prisma.user.create({ data: user });
    const [rated] = original.bundles.flatMap(({ findings }) => findings).filter(({ outcome }) => outcome === 'valid');
    const rating = { userId: user.id, verdict: 'incorrect' as const, flags: ['duplicate' as const], note: 'See #1.' };
    await prisma.findingRating.create({ data: { findingId: rated!.id, ...rating } });
    await prisma.findingDismissal.create({ data: { findingId: rated!.id, originId: rated!.id, userId: user.id, note: 'Intended.' } });
    await recover();

    const copies = await prisma.findingRating.findMany({ where: { finding: { bundle: { reviewId: review.id } } } });
    expect(copies).toMatchObject([rating]);
    expect(await prisma.findingRating.count()).toBe(2);
    expect(await prisma.findingDismissal.findMany({ where: { finding: { bundle: { reviewId: review.id } } } })).toMatchObject([
      { originId: rated!.id, userId: user.id, note: 'Intended.' },
    ]);
  });

  it('FR-VERIFY-002: counts the first assessment of the original review', async () => {
    answers = {
      'find a.ts': { defects: [defect('a.ts', 'A1')], advisories: [] },
      'check A1': verdict('a.ts', 'uncertain'),
    };
    const single = inputOf(['a.ts'], 'base', ['more.ts']);
    const crash = { ...single, readAvailable: () => Promise.reject(new Error('Stopped')) };
    await expect(start(crash)).rejects.toThrow('Stopped');
    await recover();
    await start(single);

    expect(asked).toEqual(['check A1']);
    expect(await reviewed()).toMatchObject([{ outcome: 'unresolved', assessments: 2 }]);
  });

  it('does not reuse results of another revision or base', async () => {
    await finishPartially();
    const originalId = review.id;
    await recover('other-head');
    expect(await reviewed()).toEqual([]);

    await new ReviewCheckpoints(prisma, review).reuse(originalId, { ...input, baseSha: 'new-base' });
    expect(await reviewed()).toEqual([]);
  });
});

describe('ADR 0029: take over what did not change since an earlier review', () => {
  const MODELS = { model: 'lab/model', checkModel: null as string | null };
  const first = inputOf(['a.ts', 'b.ts']);
  /** The same change with another version of b.ts. */
  const second = { ...first, headSha: 'head-2', bundles: [first.bundles[0]!, { ...first.bundles[1]!, files: [{ path: 'b.ts', status: 'added', patch: '@@ -0,0 +1 @@\n+changed' }] }] };
  const nothing = { defects: [], advisories: [] };
  const run = (input: ReviewInput, models = MODELS) =>
    reviewChange(input, 'lab/model', client, new ReviewCheckpoints(prisma, review, models), new AbortController().signal);

  beforeEach(async () => {
    answers = {
      'find a.ts': { defects: [defect('a.ts', 'A1'), defect('a.ts', 'A2')], advisories: [] },
      'check A1': verdict('a.ts', 'valid'),
      'check A2': verdict('a.ts', 'invalid'),
      'find b.ts': { defects: [defect('b.ts', 'B1')], advisories: [] },
      'check B1': verdict('b.ts', 'valid'),
    };
    await run(first);
    asked = [];
  });

  /** Start another review of the pull request, and take over what is possible. Returns the claims that it has then. */
  async function push(input: ReviewInput = second, models = MODELS, pullRequestId = review.pullRequestId) {
    review = await prisma.review.create({ data: { pullRequestId, headSha: input.headSha, status: 'running', attempts: 1 } });
    await new ReviewCheckpoints(prisma, review, models).reuseUnchanged(input);
    const copies = await prisma.finding.findMany({ where: { bundle: { reviewId: review.id } }, orderBy: { position: 'asc' } });
    return copies.map(({ candidate, outcome }) => [(candidate as { claim: string }).claim, outcome]);
  }

  it('reviews only the bundle that changed', async () => {
    expect(await push()).toEqual([['A1', 'valid'], ['A2', 'invalid']]);

    await run(second);
    expect(asked).toEqual(['find b.ts', 'check B1']);
    const bundles = await prisma.reviewedBundle.findMany({ where: { reviewId: review.id } });
    expect(bundles.filter(({ reused }) => reused).map(({ paths }) => paths)).toEqual([['a.ts']]);
    expect(await new ReviewCheckpoints(prisma, review).measure(second)).toMatchObject({ status: 'completed', filesReviewed: 2 });
  });

  it('takes over from a review that took it over itself, and only once', async () => {
    await push();
    expect(await push()).toHaveLength(2);
    await new ReviewCheckpoints(prisma, review, MODELS).reuseUnchanged(second);
    expect(await prisma.finding.count({ where: { bundle: { reviewId: review.id } } })).toBe(2);
  });

  it('keeps the dismissal and the inline comment, but does not count a rating twice', async () => {
    await prisma.user.deleteMany();
    await prisma.user.create({ data: { id: 'u1', name: 'alice', email: 'alice@example.com' } });
    const finding = await prisma.finding.findFirstOrThrow({ where: { outcome: 'valid', bundle: { paths: { equals: ['a.ts'] } } } });
    await prisma.finding.update({ where: { id: finding.id }, data: { inlineCommentId: '2000' } });
    await prisma.findingRating.create({ data: { findingId: finding.id, userId: 'u1', verdict: 'correct' } });
    await prisma.findingDismissal.create({ data: { findingId: finding.id, originId: finding.id, userId: 'u1' } });
    await push();

    const copy = await prisma.finding.findFirstOrThrow({ where: { outcome: 'valid', bundle: { reviewId: review.id } }, include: { dismissal: true } });
    expect(copy).toMatchObject({ inlineCommentId: '2000', dismissal: { originId: finding.id } });
    expect(await prisma.findingRating.count()).toBe(1);
  });

  it.each<[string, () => Promise<unknown>]>([
    ['another model', () => push(second, { ...MODELS, model: 'lab/other' })],
    ['another second model', () => push(second, { ...MODELS, checkModel: 'lab/better' })],
    ['another base', () => push({ ...second, baseSha: 'new-base' })],
    ['a changed document, which can state a rule', () => push({ ...second, bundles: [...second.bundles, ...inputOf(['rules.md']).bundles] })],
    ['a changed lock file', () => push({ ...second, skipped: [{ path: 'yarn.lock', patch: '+zod@5' }] })],
    ['another pull request', async () => {
      const { repositoryId } = await prisma.pullRequest.findFirstOrThrow();
      const { id } = await prisma.pullRequest.create({ data: { number: 8, repositoryId } });
      return push(second, MODELS, id);
    }],
    ['another prompt', async () => {
      await prisma.reviewedBundle.updateMany({ data: { promptVersion: 'candidates-1' } });
      return push();
    }],
    ['another prompt of the checks', async () => {
      await prisma.finding.updateMany({ data: { promptVersion: 'verdict-1' } });
      return push();
    }],
    ['an unfinished claim', async () => {
      await prisma.finding.updateMany({ data: { outcome: null } });
      return push();
    }],
    ['a failed bundle', async () => {
      await prisma.reviewedBundle.updateMany({ data: { failure: 'unusable' } });
      return push();
    }],
    ['a half that was not reviewed', async () => {
      await prisma.reviewedBundle.updateMany({ data: { gaps: [{ reason: 'review-failed', path: 'a.ts', cause: 'unusable' }] } });
      return push();
    }],
    ['evidence in a changed file that is not linked', async () => {
      await prisma.finding.updateMany({ data: { evidence: [{ ...line('b.ts'), observation: 'Decides it.' }] } });
      return push();
    }],
  ])('reviews everything again after %s', async (_, reviewAgain) => expect(await reviewAgain()).toEqual([]));

  it('NFR-REL-007: takes nothing over for a worker that lost the review', async () => {
    review = await prisma.review.create({ data: { pullRequestId: review.pullRequestId, headSha: 'head-2', status: 'cancelled', attempts: 1 } });
    await expect(new ReviewCheckpoints(prisma, review, MODELS).reuseUnchanged(second)).rejects.toThrow('cancelled');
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
    const checkpoints = new ReviewCheckpoints(prisma, { ...review, attempts: 1 });
    const { signal } = new AbortController();
    await expect(reviewChange(inputOf(['a.ts']), 'lab/model', losing, checkpoints, signal)).rejects.toThrow(
      'cancelled or given to another worker',
    );

    expect(await prisma.reviewedBundle.count()).toBe(0);
    // One for each look at the change.
    expect(await prisma.inferenceUsage.count()).toBe(3);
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
      { stage: 'candidates', attempt: 1 },
      { stage: 'candidates', attempt: 1 },
      { stage: 'verification', attempt: 1 },
    ]);
    expect(usage[0]!.cost!.toString()).toBe('1e-7');
  });

  it('counts an unusable answer, and counts the same answer once', async () => {
    const unusable = new UnusableAnswerError(usageOf('gen-1'));
    answers = { 'find a.ts': unusable };
    const input = inputOf(['a.ts']);
    await start(input);
    await prisma.reviewedBundle.deleteMany();
    await start(input);

    expect(await prisma.inferenceUsage.findMany()).toMatchObject([{ generationId: 'gen-1' }]);
  });
});

it('FR-EVAL-001: adds up a failed attempt and its retry, also if the job runs again', async () => {
  const none = { defects: [], advisories: [] };
  const input = inputOf(['a.ts', 'b.ts']);
  answers = { 'find a.ts': none, 'find b.ts': [new TransientInferenceError('Timeout'), none] };
  const metered = {
    async ask<T>(question: Question<T>) {
      const { answer, usage } = await client.ask(question);
      return { answer, usage: { ...usage, inputTokens: question.content.includes('Diff of "a.ts"') ? 100 : 300 } };
    },
  };
  const attempt = (attempts: number) => {
    const checkpoints = new ReviewCheckpoints(prisma, { ...review, attempts });
    return reviewChange(input, 'lab/model', metered, checkpoints, new AbortController().signal);
  };
  const tokens = async () => (await prisma.inferenceUsage.aggregate({ _sum: { inputTokens: true } }))._sum.inputTokens;

  expect(await attempt(1)).toHaveLength(1);
  expect(await tokens()).toBe(300);
  await takeOver(2);
  expect(await attempt(2)).toEqual([]);
  expect(await tokens()).toBe(1200);
  await takeOver(3);
  expect(await attempt(3)).toEqual([]);
  expect(await tokens()).toBe(1200);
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

describe('FR-VERIFY-001: report each problem of a pull request once', () => {
  const groups = (...numbers: number[]) => ({ groups: [{ numbers, correction: 'Fix it.', isCertain: true }] });
  const checkpoints = (attempts = 1) => new ReviewCheckpoints(prisma, { ...review, attempts });
  const join = (answer: object | Error) =>
    joinDuplicates(
      'lab/model',
      {
        ask: async (question) => {
          if (answer instanceof Error) throw answer;
          return { answer: question.answer.parse(answer) as any, usage: usageOf(`${review.id}-join`) };
        },
      },
      checkpoints(),
      new AbortController().signal,
    );
  const input = inputOf(['a.ts', 'b.ts']);
  const shown = async () => (await checkpoints().findReported()).map(({ candidate }) => candidate.claim);

  beforeEach(async () => {
    answers = {
      'find a.ts': { defects: [defect('a.ts', 'A')], advisories: [] },
      'find b.ts': { defects: [{ ...defect('b.ts', 'B'), severity: 'low' }], advisories: [] },
      'check A': verdict('a.ts', 'valid'),
      'check B': verdict('b.ts', 'valid'),
    };
    await start(input);
  });

  it('shows only one of two bundles that report the same problem, and keeps the outcome of the other', async () => {
    expect(await join(groups(1, 2))).toEqual([]);

    const saved = await findings();
    const byClaim = (claim: string) => saved.find(({ candidate }) => (candidate as { claim: string }).claim === claim)!;
    expect(byClaim('B')).toMatchObject({ outcome: 'valid', duplicateOfId: byClaim('A').id });
    expect(byClaim('A').duplicateOfId).toBeNull();
    expect(await shown()).toEqual(['A']);
    expect(await checkpoints().findActive(input)).toHaveLength(1);
    expect(await checkpoints().findUnrecorded()).toHaveLength(1);
    expect(groupFindings(saved.map((one) => ({ ...one, dismissal: null }))).defects).toHaveLength(1);
    expect(await prisma.inferenceUsage.count({ where: { stage: 'deduplication' } })).toBe(1);
  });

  it('shows both if the model gives no usable answer, and reports a failure that may pass', async () => {
    expect(await join(new UnusableAnswerError(usageOf(`${review.id}-unusable`)))).toEqual([]);
    const failure = new TransientInferenceError('Busy.');
    expect(await join(failure)).toEqual([failure]);
    expect(await shown()).toHaveLength(2);
  });

  it('looks for duplicates again in a recovery, and keeps a repeated finding dismissed', async () => {
    await join(groups(1, 2));
    const [kept] = (await findings()).filter(({ duplicateOfId }) => duplicateOfId === null);
    await prisma.findingDismissal.create({ data: { findingId: kept!.id, originId: kept!.id } });
    const { id: recoversId, pullRequestId } = review;
    review = await prisma.review.create({
      data: { pullRequestId, headSha: 'head', status: 'running', attempts: 1, recoversId },
    });
    await checkpoints().reuse(recoversId, input);
    expect((await shown()).sort()).toEqual(['A', 'B']);

    await join(groups(1, 2));
    expect(await shown()).toEqual(['A']);
    expect(await checkpoints().findActive(input)).toEqual([]);
  });
});
