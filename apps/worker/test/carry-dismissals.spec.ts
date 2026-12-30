import { cancelReviews, PrismaService, type Review } from '@slopslap/backend';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config/config.js';
import type { ReviewInput } from '../src/context/review-input.js';
import { InferenceError, type Question, TransientInferenceError } from '../src/inference/inference-client.js';
import { carryDismissals } from '../src/reviews/carry-dismissals.js';
import { ReviewCheckpoints } from '../src/reviews/review-checkpoints.js';
import { advisory, defect } from './fixtures/findings.js';

const prisma = new PrismaService(loadConfig(process.env));
const { signal } = new AbortController();

/** A change to the file that the finding fixtures are about. */
const inputOf = (patch = '@@ -0,0 +1 @@\n+a', baseSha = 'base'): ReviewInput => ({
  baseSha,
  headSha: 'head',
  bundles: [{ files: [{ path: defect('high').location.path, status: 'added', patch }], project: [], related: [], callers: [], available: [], nearby: [] }],
  sources: new Map(),
  skipped: [],
  notes: [],
  gaps: [],
  readAvailable: async () => '',
  findName: async () => [],
});

let pullRequestId: string;
let repositoryId: string;
/** The questions to the model, and what it answers to each. */
let asked: string[];
let answer: object | Error;

const client = {
  async ask<T>({ content, answer: form }: Question<T>) {
    asked.push(content);
    if (answer instanceof Error) throw answer;
    const usage = {
      generationId: `g${asked.length}-${Math.random()}`,
      requestedModel: 'm',
      model: 'm',
      provider: null,
      inputTokens: 1,
      cachedInputTokens: null,
      outputTokens: 1,
      cost: null,
      durationMs: 1,
    };
    return { answer: form.parse(answer), usage };
  },
};

beforeEach(async () => {
  asked = [];
  answer = { same: 1, isCertain: true };
  await prisma.repository.deleteMany();
  const repository = { create: { githubId: '1', installationId: '555', owner: 'acme', name: 'repo-1' } };
  ({ id: pullRequestId, repositoryId } = await prisma.pullRequest.create({ data: { number: 7, repository } }));
});
afterAll(() => prisma.$disconnect());

/** Save the checked findings of a review, as the worker does. The answer has the review and its finding IDs. */
async function review(claims: object[], input = inputOf(), pullRequest = pullRequestId) {
  const row = await prisma.review.create({
    data: { headSha: input.headSha, status: 'running', attempts: 1, pullRequestId: pullRequest },
  });
  const candidates = {
    defects: claims.filter((claim) => 'severity' in claim),
    advisories: claims.filter((claim) => !('severity' in claim)),
    gaps: [],
    unsupported: 0,
    promptVersion: 'p',
  };
  const checkpoints = new ReviewCheckpoints(prisma, row);
  const findings = await checkpoints.saveCandidates(input.bundles[0]!, input, candidates as never);
  for (const bundle of input.bundles.slice(1)) {
    await checkpoints.saveCandidates(bundle, input, { ...candidates, defects: [], advisories: [] } as never);
  }
  const ids = findings.map(({ id }) => id);
  await prisma.finding.updateMany({ where: { id: { in: ids } }, data: { outcome: 'valid' } });
  return { row, ids };
}
const dismiss = (findingId: string) =>
  prisma.findingDismissal.create({ data: { findingId, originId: findingId, note: 'Intended.' } });
const carry = (row: Review, input = inputOf()) =>
  carryDismissals(input, 'lab/model', client, new ReviewCheckpoints(prisma, row), signal);
const dismissalOf = (findingId: string) => prisma.findingDismissal.findUnique({ where: { findingId } });

describe('FR-FEEDBACK-002: keep a dismissal in later reviews', () => {
  it('dismisses the same finding again, and keeps who did it and why', async () => {
    const before = await review([defect('high', 'Divides by zero.')]);
    const { createdAt } = await dismiss(before.ids[0]!);
    const after = await review([defect('medium', 'The divisor can be zero.')]);
    expect(await carry(after.row)).toEqual([]);

    expect(await dismissalOf(after.ids[0]!)).toMatchObject({ originId: before.ids[0], note: 'Intended.', createdAt });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatch(/Dismissed claims[^]*Divides by zero\.[^]*New claim[^]*The divisor can be zero\./);
    expect(await prisma.inferenceUsage.findMany()).toMatchObject([{ stage: 'comparison', reviewId: after.row.id }]);
  });

  it('keeps it even if a review in between did not report the finding', async () => {
    const before = await review([defect('high')]);
    await dismiss(before.ids[0]!);
    const between = await review([]);
    await carry(between.row);
    const after = await review([defect('high')]);
    await carry(after.row);

    expect(await dismissalOf(after.ids[0]!)).not.toBeNull();
  });

  it.each([
    ['the model sees another problem', { same: null, isCertain: true }],
    ['the model is not certain', { same: 1, isCertain: false }],
    ['the model names a claim that does not exist', { same: 2, isCertain: true }],
  ])('leaves a finding at the same place active if %s', async (_, reply) => {
    await dismiss((await review([defect('high')])).ids[0]!);
    const after = await review([defect('high')]);
    answer = reply;
    await carry(after.row);

    expect(asked).toHaveLength(1);
    expect(await dismissalOf(after.ids[0]!)).toBeNull();
  });

  it.each([
    ['the code changed', inputOf('@@ -0,0 +1 @@\n+b')],
    ['the base changed', inputOf(undefined, 'other')],
    ['a change could go unnoticed', { ...inputOf(), gaps: [{ reason: 'file-limit' as const }] }],
  ])('does not even ask if %s', async (_, input) => {
    await dismiss((await review([defect('high')])).ids[0]!);
    const after = await review([defect('high')], input);
    await carry(after.row, input);

    expect(asked).toEqual([]);
    expect(await dismissalOf(after.ids[0]!)).toBeNull();
  });

  describe('if a check rests on a file that is not linked to the finding', () => {
    /** The other side of an interface, which the change may contain too. */
    const withOther = (isChanged: boolean): ReviewInput => {
      const [own] = inputOf().bundles;
      const other = { files: [{ path: 'main.ts', status: 'added', patch: '+a' }], project: [], related: [], callers: [], available: [], nearby: [] };
      return { ...inputOf(), bundles: [{ ...own!, nearby: ['main.ts'] }, ...(isChanged ? [other] : [])] };
    };
    const restOn = (id: string, path: string) =>
      prisma.finding.update({ where: { id }, data: { evidence: [{ path, startLine: 1, endLine: 1, observation: 'Checks it.' }] } });

    it.each([
      { name: 'asks if nobody changed it', then: false, now: false, asks: 1 },
      { name: 'does not ask if it is changed now', then: false, now: true, asks: 0 },
      { name: 'does not ask if it was changed then', then: true, now: false, asks: 0 },
    ])('$name', async ({ then, now, asks }) => {
      const before = await review([defect('high')], withOther(then));
      await dismiss(before.ids[0]!);
      await restOn(before.ids[0]!, 'main.ts');
      const after = await review([defect('high')], withOther(now));
      await carry(after.row, withOther(now));

      expect(asked).toHaveLength(asks);
      expect((await dismissalOf(after.ids[0]!)) !== null).toBe(asks === 1);
    });

    it('does not ask if the claim itself cites it and it is changed now', async () => {
      const claim = { ...defect('high'), evidence: [{ path: 'main.ts', startLine: 1, endLine: 1, observation: 'Calls it.' }] };
      await dismiss((await review([claim], withOther(false))).ids[0]!);
      const after = await review([claim], withOther(true));
      await carry(after.row, withOther(true));

      expect(asked).toEqual([]);
      expect(await dismissalOf(after.ids[0]!)).toBeNull();
    });

    it('does not ask if only the new check rests on it', async () => {
      await dismiss((await review([defect('high')], withOther(true))).ids[0]!);
      const after = await review([defect('high')], withOther(true));
      await restOn(after.ids[0]!, 'main.ts');
      await carry(after.row, withOther(true));

      expect(asked).toEqual([]);
    });

    it('asks if the check rests on the changed file itself', async () => {
      const before = await review([defect('high')], withOther(true));
      await dismiss(before.ids[0]!);
      await restOn(before.ids[0]!, defect('high').location.path);
      const after = await review([defect('high')], withOther(true));
      await carry(after.row, withOther(true));

      expect(asked).toHaveLength(1);
    });
  });

  it('does not ask without a dismissal, or about another kind of finding', async () => {
    const before = await review([defect('high')]);
    const after = await review([advisory('Advice.')]);
    await carry(after.row);
    await dismiss(before.ids[0]!);
    await carry(after.row);

    expect(asked).toEqual([]);
  });

  it('does not ask about a claim that the checks refuted', async () => {
    await dismiss((await review([defect('high')])).ids[0]!);
    const after = await review([defect('high')]);
    await prisma.finding.update({ where: { id: after.ids[0]! }, data: { outcome: 'invalid' } });
    await carry(after.row);

    expect(asked).toEqual([]);
  });

  it('compares only findings that depend on the same code', async () => {
    const [bundle] = inputOf().bundles;
    const other = { ...bundle!, files: [{ path: 'src/other.ts', status: 'added', patch: '@@ -0,0 +1 @@\n+o' }] };
    const input = { ...inputOf(), bundles: [bundle!, other] };
    await dismiss((await review([defect('high')], input)).ids[0]!);
    const after = await review([defect('high')], { ...input, bundles: [other, bundle!] });
    await carry(after.row, input);

    expect(asked).toEqual([]);
  });

  it('judges every pull request on its own', async () => {
    await dismiss((await review([defect('high')])).ids[0]!);
    const other = await prisma.pullRequest.create({ data: { number: 8, repositoryId } });
    const after = await review([defect('high')], inputOf(), other.id);
    await carry(after.row);

    expect(asked).toEqual([]);
    expect(await dismissalOf(after.ids[0]!)).toBeNull();
  });

  it('uses each dismissal for one finding, also when the comparison is repeated', async () => {
    await dismiss((await review([defect('high')])).ids[0]!);
    const after = await review([defect('high', 'First.'), defect('high', 'Second.')]);
    await carry(after.row);
    await carry(after.row);

    expect(asked).toHaveLength(1);
    expect(await dismissalOf(after.ids[1]!)).toBeNull();
  });

  it('forgets a dismissal that a person reversed', async () => {
    const before = await review([defect('high')]);
    await dismiss(before.ids[0]!);
    const after = await review([defect('high')]);
    const reverse = {
      async ask<T>(question: Question<T>) {
        await prisma.findingDismissal.deleteMany();
        return client.ask(question);
      },
    };
    await carryDismissals(inputOf(), 'lab/model', reverse, new ReviewCheckpoints(prisma, after.row), signal);

    expect(await prisma.findingDismissal.count()).toBe(0);
  });

  it('leaves the finding active if the model gives no answer, and reports only failures that may pass', async () => {
    await dismiss((await review([defect('high')])).ids[0]!);
    const after = await review([defect('high')]);
    answer = new InferenceError('HTTP 400');
    expect(await carry(after.row)).toEqual([]);
    answer = new TransientInferenceError('Timeout');
    expect(await carry(after.row)).toEqual([answer]);

    expect(await dismissalOf(after.ids[0]!)).toBeNull();
  });

  it('NFR-REL-007: changes nothing after the review was cancelled', async () => {
    await dismiss((await review([defect('high')])).ids[0]!);
    const after = await review([defect('high')]);
    await cancelReviews(prisma, { id: after.row.id });

    await expect(carry(after.row)).rejects.toThrow('cancelled or given to another worker');
    expect(await dismissalOf(after.ids[0]!)).toBeNull();
  });
});
