import { PrismaService } from '@slopslap/backend';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig, type WorkerConfig } from '../src/config/config.js';
import { describeChange } from '../src/context/change.js';
import { collectInput } from '../src/context/review-input.js';
import { connectAi } from '../src/inference/connect-ai.js';
import type { DefectCandidate } from '../src/pipeline/candidate-prompt.js';
import { type Verification, verifyCandidates } from '../src/pipeline/verify-candidates.js';
import { ReviewRunner } from '../src/reviews/review-runner.js';
import {
  type ChangeFixture,
  compareFixture,
  distantGuard,
  guardInAnotherFile,
  intendedBehavior,
  missingGuard,
  openFixture,
} from '../test/fixtures/changes.js';

/** A model without a private endpoint, to show that nothing is sent. Change it if it gets one. */
const MODEL_WITHOUT_PRIVATE_ROUTE = 'google/gemini-3.8-flash';
const API_URL = 'https://openrouter.ai/api/v1';

let config: WorkerConfig;
let prisma: PrismaService;
/** The body of every question to a model. */
let sent: any[];
const realFetch = globalThis.fetch;

beforeAll(() => {
  config = loadConfig(process.env);
  prisma = new PrismaService(config);
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.method === 'POST') sent.push(await request.clone().json());
    return realFetch(request);
  };
});
beforeEach(() => {
  sent = [];
});
afterAll(async () => {
  globalThis.fetch = realFetch;
  await prisma.$disconnect();
});

/** Review a fixture as the worker does, but without GitHub and the queue. */
async function review(fixture: ChangeFixture, model = config.ai!.reviewModel) {
  await prisma.repository.deleteMany();
  const repository = { create: { githubId: '1', installationId: '1', owner: 'fixtures', name: fixture.id } };
  const row = await prisma.review.create({
    data: {
      headSha: 'head',
      status: 'running',
      // The last attempt, so a temporary failure is reported instead of retried.
      attempts: 3,
      pullRequest: { create: { number: 1, repository } },
    },
  });
  const { signal } = new AbortController();
  const change = describeChange({ baseSha: 'base', headSha: 'head', files: compareFixture(fixture) });
  const input = await collectInput(change, openFixture(fixture), signal);
  const start = performance.now();
  const coverage = await new ReviewRunner({ ...config, ai: { ...config.ai!, reviewModel: model } }, prisma).run(row, input, signal);
  const seconds = Math.round((performance.now() - start) / 100) / 10;
  const findings = await prisma.finding.findMany({ orderBy: { position: 'asc' } });
  const usage = await prisma.inferenceUsage.findMany({ orderBy: { createdAt: 'asc' } });
  return { coverage, findings, usage, seconds };
}

/** Ask OpenRouter what it charged. The record appears a few seconds after the answer. */
async function readCharge(id: string): Promise<{ cost: number }> {
  for (let attempt = 1; ; attempt++) {
    const response = await realFetch(`${API_URL}/generation?id=${encodeURIComponent(id)}`, {
      headers: { authorization: `Bearer ${config.ai!.openRouterApiKey}` },
    });
    if (response.ok) {
      const { data } = (await response.json()) as { data: { total_cost: number } };
      return { cost: data.total_cost };
    }
    if (attempt === 10) throw new Error(`OpenRouter has no record of a request (HTTP ${response.status}).`);
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
}

describe('live review of synthetic changes', () => {
  // The expected result is a judgment of the model, so a different one is reported and does not fail the check.
  it.each([
    [guardInAnotherFile, 'no confirmed defect'],
    [distantGuard, 'no confirmed defect'],
    [intendedBehavior, 'no confirmed defect'],
    [missingGuard, 'a confirmed defect'],
  ])('$id', async (fixture, expected) => {
    const { coverage, findings, usage, seconds } = await review(fixture);

    const confirmed = findings.filter(({ kind, outcome }) => kind === 'defect' && outcome === 'valid');
    const charges = await Promise.all(usage.map(({ generationId }) => readCharge(generationId)));
    console.log(
      JSON.stringify(
        {
          fixture: fixture.id,
          expected,
          asExpected: coverage.status === 'completed' && confirmed.length > 0 === (expected === 'a confirmed defect'),
          status: coverage.status,
          gaps: coverage.gaps,
          findings: findings.map(({ kind, outcome, assessments, question, candidate }) => {
            const { claim, severity } = candidate as { claim: string; severity?: string };
            return { kind, severity, outcome, assessments, claim, question };
          }),
          usage: usage.map(({ stage, model, provider, inputTokens, outputTokens, cost, durationMs }) => ({
            stage,
            model,
            provider,
            inputTokens,
            outputTokens,
            cost: cost?.toNumber(),
            durationMs,
          })),
          seconds,
        },
        null,
        1,
      ),
    );

    expect(coverage).toMatchObject({ status: 'completed', filesTotal: 1, filesReviewed: 1 });
    expect(findings.every(({ assessments }) => assessments >= 1 && assessments <= 2)).toBe(true);
    // NFR-SEC-006: every question carries the privacy rules, and names the endpoints that may answer.
    expect(sent.length).toBeGreaterThan(0);
    for (const { provider } of sent) {
      expect(provider).toMatchObject({ zdr: true, data_collection: 'deny', only: expect.any(Array) });
      expect(provider.only).not.toHaveLength(0);
    }
    // FR-EVAL-001: one usage record per question, with the cost that OpenRouter charged.
    expect(usage).toHaveLength(sent.length);
    for (const [i, { cost }] of usage.entries()) expect(cost?.toNumber()).toBeCloseTo(charges[i]!.cost, 6);
  });
});

/** A claim that sounds right if one reads only the changed file. */
function falseClaim(path: string, line: number, texts: Pick<DefectCandidate, 'claim' | 'trigger' | 'consequence'>) {
  const location = { path, startLine: line, endLine: line };
  return {
    ...texts,
    location,
    category: 'edge-case' as const,
    severity: 'high' as const,
    evidence: [{ ...location, observation: 'The changed line.' }],
    requirement: null,
    openQuestion: null,
  };
}
const dividesByZero = falseClaim('src/pay.ts', 5, {
  claim: 'average() divides by zero if count is 0.',
  trigger: 'average() is called with count 0.',
  consequence: 'It returns Infinity or NaN instead of an average.',
});
const staysDisabled = falseClaim('src/submit.ts', 4, {
  claim: 'The Submit button wrongly stays disabled after a user edits the form.',
  trigger: 'A user edits the form and has not confirmed the address.',
  consequence: 'The user cannot submit the form.',
});

describe('live check of planted false claims', () => {
  it.each([
    [guardInAnotherFile, dividesByZero],
    [distantGuard, dividesByZero],
    [intendedBehavior, staysDisabled],
  ])('$id: does not confirm the claim', async (fixture, candidate) => {
    const { signal } = new AbortController();
    const change = describeChange({ baseSha: 'base', headSha: 'head', files: compareFixture(fixture) });
    const input = await collectInput(change, openFixture(fixture), signal);
    const client = connectAi(config.ai!);
    const results: Verification[] = [];
    const steps = {
      saveFirst: async () => {},
      saveResult: async (_: string, result: Verification) => void results.push(result),
      saveFailure: (_: string, error: unknown) => Promise.reject(error),
    };
    await verifyCandidates(
      [{ id: 'planted', candidate, first: null }],
      input.bundles[0]!,
      input,
      config.ai!.reviewModel,
      client,
      steps,
      signal,
    );
    const { outcome, assessments, evidence, question } = results[0]!;
    console.log(JSON.stringify({ planted: fixture.id, outcome, assessments, evidence, question }));

    expect(outcome).not.toBe('valid');
    expect(sent).toHaveLength(assessments);
  });
});

it('NFR-SEC-006: sends nothing to a model without a private route', async () => {
  const { coverage, usage } = await review(guardInAnotherFile, MODEL_WITHOUT_PRIVATE_ROUTE);

  expect(sent).toEqual([]);
  expect(usage).toEqual([]);
  expect(coverage).toMatchObject({ status: 'failed', gaps: [{ cause: 'unroutable' }] });
});
