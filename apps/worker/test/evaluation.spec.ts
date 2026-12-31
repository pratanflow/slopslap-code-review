import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { main } from '../src/evaluation/cli.js';
import { compareRuns, decide } from '../src/evaluation/compare.js';
import {
  type Dataset,
  type EvaluationCase,
  openWorkspace,
  readDataset,
  type ReferenceDefect,
} from '../src/evaluation/dataset.js';
import { runDataset, type RunRequest } from '../src/evaluation/run-dataset.js';
import {
  type CaseResult,
  type Criteria,
  type Decision,
  type RecordedFinding,
  type Run,
  RunStore,
} from '../src/evaluation/run-record.js';
import { type Report, scoreRun } from '../src/evaluation/score.js';
import { showReport } from '../src/evaluation/show.js';
import { InferenceError, TransientInferenceError, UnusableAnswerError } from '../src/inference/inference-client.js';
import { DECISIONS, defect, ScriptedModel, usage } from './fixtures/scripted-model.js';

// Starting the linters takes most of a second for each case. lint.spec.ts tests them.
vi.mock('../src/context/lint.js', () => ({ lintChange: async () => [] }));

const SMOKE = 'evaluation/smoke';
const { signal } = new AbortController();

let directory: string;
let runs: string;
let store: RunStore;
let model: ScriptedModel;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'evaluation-'));
  runs = join(directory, 'runs');
  store = new RunStore(runs);
  model = new ScriptedModel();
});
afterEach(() => rmSync(directory, { recursive: true }));

/** Run a command with the scripted model. */
async function evaluate(...args: string[]) {
  const lines: string[] = [];
  const surroundings = { print: (text: string) => lines.push(text), client: model };
  const status = await main([...args, '--runs', runs], { OPENROUTER_API_KEY: 'key' }, signal, surroundings);
  return { status, text: lines.join('\n') };
}

const run = async (request: Partial<RunRequest> = {}) =>
  runDataset(
    store,
    {
      ...{ dataset: readDataset(SMOKE, 'smoke'), partition: 'smoke', experimentId: 'EXP-001', model: 'lab/model' },
      ...{ client: model, criteria: null, wait: async () => {} },
      ...request,
    },
    signal,
  );

function saveDecisions(runId: string, skip = 0): void {
  const { results } = store.read(runId);
  const lines = DECISIONS.slice(skip).map(([caseId, position, defectId]) => {
    const { findingId } = results.find((result) => result.caseId === caseId)!.findings[position]!;
    const common = {
      findingId,
      decidedBy: 'fixture',
      rationale: 'Fixture.',
      hasSupportingEvidence: position === 1 ? null : true,
    };
    return JSON.stringify(defectId ? { ...common, verdict: 'match', defectId } : { ...common, verdict: 'refuted' });
  });
  writeFileSync(store.decisionsPath(runId), lines.join('\n'));
}

/** Copy the smoke dataset, and change one of its files. */
function changeDataset(file: string, change: (content: string) => string): string {
  const copy = join(directory, 'dataset');
  cpSync(SMOKE, copy, { recursive: true });
  writeFileSync(join(copy, file), change(readFileSync(join(copy, file), 'utf8')));
  return copy;
}

const unusable = () => new UnusableAnswerError(usage());

describe('smoke benchmark: verification of the same candidates', () => {
  it('compares both configurations from saved decisions, without asking again', async () => {
    const options = ['--partition', 'smoke', '--model', 'lab/model', '--json'];
    const first = await evaluate('run', SMOKE, '--experiment', 'EXP-001', ...options);
    const baseline = JSON.parse(first.text) as Run;
    expect(first.status).toBe(0);
    // Three looks at each of five bundles, and one choice of further files.
    expect(model.asked).toHaveLength(16);

    const second = await evaluate('run', SMOKE, '--experiment', 'EXP-002', ...options, '--candidates', baseline.runId);
    const candidate = JSON.parse(second.text) as Run;
    expect(second.status).toBe(0);
    // One question for each bundle with claims, and one about the repeated claims of the orders. None asks for candidates.
    expect(model.asked).toHaveLength(16 + 4 + 1);
    expect(candidate).toMatchObject({ candidatesFrom: baseline.runId, configuration: { verification: 'llm' } });

    const claims = (runId: string) =>
      store
        .read(runId)
        .results.map(({ caseId, findings }) => [caseId, findings.map((one) => [one.findingId, one.candidate])]);
    expect(claims(candidate.runId)).toEqual(claims(baseline.runId));

    const dropped = ({ runId }: Run) => store.read(runId).results.map(({ unsupported }) => unsupported);
    expect([dropped(baseline), dropped(candidate)]).toEqual([
      [0, 1, 0, 0, 0],
      [0, 1, 0, 0, 0],
    ]);

    saveDecisions(baseline.runId);
    model.asked = [];
    const { status, text } = await evaluate('compare', SMOKE, baseline.runId, candidate.runId, '--json');
    expect(model.asked).toEqual([]);
    expect(status).toBe(0);
    const { baseline: before, candidate: after, comparison } = JSON.parse(text);
    expect(before.report).toMatchObject({
      problems: [],
      coverage: { filesTotal: 5, filesReviewed: 5 },
      scores: {
        ...{ cases: 5, references: 5, detected: 3, refuted: 3, missed: 2 },
        precision: { count: 4, of: 7 },
        recall: { count: 3, of: 5, value: 0.6 },
        criticalRecall: { count: 1, of: 1 },
        duplicates: { count: 1, of: 7 },
        unresolved: { count: 0, of: 8 },
        outcomes: { defect: { unverified: 7 }, advisory: { unverified: 1 } },
        quality: {
          evidence: { count: 3, of: 3, notJudged: 1 },
          location: { count: 4, of: 4 },
          severity: { count: 3, of: 4 },
        },
      },
      resources: { requests: 16, inputTokens: 1600, outputTokens: 160 },
    });
    expect(after.report.scores).toMatchObject({
      ...{ detected: 3, refuted: 0, missed: 2 },
      // The report shows only one of the two claims about the owner of an order.
      precision: { count: 3, of: 3, value: 1 },
      duplicates: { count: 0, of: 3 },
      recall: { value: 0.6 },
      unresolved: { count: 1, of: 8 },
      outcomes: { defect: { valid: 4, invalid: 2, unresolved: 1 }, advisory: { valid: 1 } },
    });
    // The verified pipeline also pays for the candidates.
    expect(after.report.resources).toMatchObject({ requests: 21, inputTokens: 2100 });
    expect(after.report.resources.cost).toBeCloseTo(0.21);
    expect(after.report.resources.costPerPullRequest).toBeCloseTo(0.042);
    expect(after.report.resources.costPerValidFinding).toBeCloseTo(0.07);
    expect(after.report.byLanguage.python).toMatchObject({
      references: 1,
      precision: { value: null },
      recall: { value: 0 },
    });
    expect(comparison.configuration).toContain('verification: none → llm');
    // Without criteria there is no decision, although the comparison is complete.
    expect(comparison).toMatchObject({ obstacles: [], decision: { result: 'inconclusive' } });
  });

  it('shows the results as text', async () => {
    const { runId } = await run();
    saveDecisions(runId);
    const { status, text } = await evaluate('score', SMOKE, runId);
    expect(status).toBe(0);
    expect(text).toContain('Precision             57.1% (4 of 7)');
    expect(text).toContain('Recall                60.0% (3 of 5)');
    expect(text).toContain('Only python\nPrecision             unavailable (0 of 0)');
    expect((await evaluate('compare', SMOKE, runId, runId)).text).toMatch(
      /^Precision +57\.1% → 57\.1%, 0\.0 percentage points$/m,
    );
  });

  it('never shows labels, provenance, or the name of a case to the model', async () => {
    const { runId } = await run();
    await run({ candidatesFrom: runId });
    const sent = model.asked.join('\n');
    expect(sent).toContain('Users may delete only their own orders.');
    for (const secret of ['owner of the order is not checked', 'Slopslap', 'submit-confirmed', 'orders-1', 'cripted']) {
      expect(sent).not.toContain(secret);
    }
  });
});

describe('FR-EVAL-005: runs are saved', () => {
  it('keeps two runs of the same experiment apart, with everything needed to repeat them', async () => {
    const [one, two] = [await run(), await run()];
    expect(one.runId).not.toBe(two.runId);
    expect(store.read(one.runId).results).toHaveLength(5);
    expect(store.read(two.runId).run).toMatchObject({
      ...{ experimentId: 'EXP-001', status: 'complete', scoringRules: 'scoring-1', candidatesFrom: null },
      dataset: {
        version: 'smoke-1',
        partition: 'smoke',
        caseIds: ['average', 'orders', 'submit-confirmed', 'submit-rule-missing', 'submit-unconfirmed'],
      },
      configuration: { model: 'lab/model', prompts: { candidates: 'candidates-8' } },
      environment: { node: process.version, revision: expect.stringMatching(/^\w{40}$/) },
    });
    expect(store.read(one.runId).results[1]!.usage).toMatchObject([
      { model: 'lab/model-1', provider: 'Lab', cost: 0.01 },
      { model: 'lab/model-1', provider: 'Lab', cost: 0.01 },
      { model: 'lab/model-1', provider: 'Lab', cost: 0.01 },
    ]);
  });

  it('keeps failed cases and the results of the others', async () => {
    const unusable = new UnusableAnswerError(usage());
    model.failures = {
      'Diff of "src/orders.ts"': [unusable],
      'Diff of "shop/average.py"': [new Error('A defect of Slopslap')],
    };
    const { runId, status } = await run();

    expect(status).toBe('incomplete');
    const { results } = store.read(runId);
    expect(results.map(({ caseId, status, failure }) => [caseId, status, failure])).toEqual([
      ['average', 'failed', 'Error: A defect of Slopslap'],
      ['orders', 'failed', 'unusable'],
      ['submit-confirmed', 'complete', null],
      ['submit-rule-missing', 'complete', null],
      ['submit-unconfirmed', 'complete', null],
    ]);
    // The useless answer was paid for.
    expect(results[1]!.usage).toHaveLength(1);

    const { status: exit, text } = await evaluate('score', SMOKE, runId);
    expect(exit).toBe(2);
    expect(text).toContain('- Failed cases: average (Error: A defect of Slopslap), orders (unusable)');
    await expect(run({ candidatesFrom: runId })).rejects.toThrow('is not complete');
  });

  it('reports a failed check, and does not count the claim as refuted', async () => {
    const { runId } = await run();
    // Once together with the other claims, and once alone.
    model.failures = { 'page size can be negative': [unusable(), unusable()] };
    const second = await run({ candidatesFrom: runId });
    expect(second.status).toBe('incomplete');
    const orders = store.read(second.runId).results.find(({ caseId }) => caseId === 'orders')!;
    expect(orders).toMatchObject({ status: 'failed', failure: 'unusable' });
    expect(orders.findings.map(({ outcome }) => outcome)).toEqual(['valid', 'valid', 'valid', null, 'valid']);
  });

  it('continues after a failure that may pass, and gives up after three attempts', async () => {
    const timeout = (retryAfterMs: number) => new TransientInferenceError('Timeout', retryAfterMs);
    model.failures = {
      'Diff of "src/orders.ts"': [timeout(20_000)],
      'Diff of "shop/average.py"': [timeout(0), timeout(90_000), timeout(0)],
    };
    const waits: number[] = [];
    const { runId } = await run({ wait: async (ms) => waits.push(ms) });
    expect(waits).toEqual([10_000, 60_000, 20_000]);
    expect(store.read(runId).results.slice(0, 2)).toMatchObject([
      { status: 'failed', failure: 'inferenceUnavailable', retries: 2 },
      { status: 'complete', failure: null, retries: 1 },
    ]);
  });

  it('keeps what is finished when it is stopped', async () => {
    const stop = new AbortController();
    const onCase = ({ caseId }: CaseResult) => caseId === 'orders' && stop.abort();
    const request = {
      dataset: readDataset(SMOKE, 'smoke'),
      partition: 'smoke',
      experimentId: 'E',
      model: 'm',
    } as const;
    const { runId, status } = await runDataset(
      store,
      { ...request, client: model, criteria: null, onCase },
      stop.signal,
    );
    expect(status).toBe('incomplete');
    const { text, status: exit } = await evaluate('score', SMOKE, runId);
    expect(exit).toBe(2);
    expect(text).toContain('Cases that were not reviewed: submit-confirmed, submit-rule-missing, submit-unconfirmed');
  });

  it('records what a stopped question left behind', async () => {
    const stop = new AbortController();
    const stopping = {
      ask: async () => {
        stop.abort();
        throw new Error('Aborted');
      },
    };
    const request = {
      dataset: readDataset(SMOKE, 'smoke'),
      partition: 'smoke',
      experimentId: 'E',
      model: 'm',
    } as const;
    const { runId } = await runDataset(store, { ...request, client: stopping, criteria: null }, stop.signal);
    expect(store.read(runId).results).toMatchObject([{ caseId: 'average', status: 'failed', failure: 'stopped' }]);
  });

  it('does not repeat a check that failed for good while another one is retried', async () => {
    const { runId } = await run();
    model.failures = {
      // Once together with the other claims, and once alone.
      'An empty list throws': [unusable(), unusable()],
      'page size can be negative': [new TransientInferenceError('Timeout')],
    };
    model.asked = [];
    const second = await run({ candidatesFrom: runId });
    expect(second.status).toBe('incomplete');
    expect(model.asked.filter((content) => content.includes('An empty list throws'))).toHaveLength(2);
    expect(model.asked.filter((content) => content.includes('page size can be negative'))).toHaveLength(3);
  });

  it('keeps the coverage of the candidates, and fails if a claim no longer belongs to any files', async () => {
    const { runId } = await run();
    const file = join(runs, runId, 'cases.jsonl');
    const gaps = [{ reason: 'change-not-reviewed', path: 'src/big.ts' }];
    const change = (result: CaseResult) => ({
      ...{ ...result, filesTotal: 2, gaps },
      findings: result.findings.map((one) => ({ ...one, bundle: result.caseId === 'orders' ? 'other' : one.bundle })),
    });
    writeFileSync(
      file,
      store
        .read(runId)
        .results.map((result) => `${JSON.stringify(change(result))}\n`)
        .join(''),
    );

    const second = await run({ candidatesFrom: runId });
    expect(store.read(second.runId).results.slice(1, 3)).toMatchObject([
      { caseId: 'orders', status: 'failed', failure: 'unchecked' },
      { caseId: 'submit-confirmed', status: 'complete', filesTotal: 2, filesReviewed: 1, gaps },
    ]);
  });

  it('never replaces a run, and tells the shell that one is incomplete', async () => {
    model.failures = { 'Diff of "shop/average.py"': [new InferenceError('HTTP 400')] };
    const options = ['--partition', 'smoke', '--model', 'lab/model', '--json', '--experiment', 'E'];
    const { status, text } = await evaluate('run', SMOKE, ...options);
    const saved = JSON.parse(text) as Run;
    expect([status, saved.status]).toEqual([2, 'incomplete']);
    expect(() => store.create(saved)).toThrow('EEXIST');
    expect((await evaluate('compare', SMOKE, saved.runId, saved.runId)).status).toBe(2);
  });

  it('records the second model, and what the first assessment said', async () => {
    const { runId } = await run();
    await expect(run({ checkModel: 'lab/better' })).rejects.toThrow('needs candidates');
    const checked = await run({ candidatesFrom: runId, checkModel: 'lab/better' });
    const { run: saved, results } = store.read(checked.runId);
    expect(saved.configuration).toMatchObject({ model: 'lab/model', checkModel: 'lab/better' });
    const again = results.flatMap(({ findings }) => findings).filter(({ assessments }) => assessments === 2);
    expect(again.length).toBeGreaterThan(0);
    expect(again.every(({ firstVerdict }) => firstVerdict === 'valid' || firstVerdict === 'uncertain')).toBe(true);
  });

  it('verifies only candidates of the same dataset', async () => {
    const { runId } = await run();
    const verified = await run({ candidatesFrom: runId });
    await expect(run({ candidatesFrom: verified.runId })).rejects.toThrow('did not ask for candidates');
    const newer = readDataset(
      changeDataset('dataset.json', () => '{"version":"smoke-2"}'),
      'smoke',
    );
    model.asked = [];
    await expect(run({ candidatesFrom: runId, dataset: newer })).rejects.toThrow('another version of the dataset');
    await expect(run({ candidatesFrom: '../runs' })).rejects.toThrow('There is no run');
    expect(model.asked).toEqual([]);
  });
});

describe('FR-EVAL-003: decisions', () => {
  it('stays incomplete until every report has a decision', async () => {
    const { runId } = await run();
    saveDecisions(runId, 1);
    const { status, text } = await evaluate('score', SMOKE, runId);
    expect(status).toBe(2);
    expect(text).toMatch(/Reports without a decision: submit-unconfirmed\/\w+\/0/);
  });

  it('uses corrected labels for a saved run, and says so', async () => {
    const { runId } = await run();
    saveDecisions(runId);
    const corrected = changeDataset('labels.jsonl', (labels) =>
      labels.replace('"severity": "critical"', '"severity": "high"'),
    );
    const { status, text } = await evaluate('score', corrected, runId);
    expect(status).toBe(0);
    expect(text).toContain('The labels were changed after the run.');
    expect(text).toContain('Critical recall       unavailable (0 of 0)');
    expect(model.asked).toHaveLength(16);
  });

  it('does not score a run against other cases', async () => {
    const { runId } = await run();
    const other = changeDataset('cases.jsonl', (cases) => cases.replace('head-1', 'head-2'));
    await expect(evaluate('score', other, runId)).rejects.toThrow('used other cases');
  });

  it.each([
    ['names a defect that', (line: object) => ({ ...line, verdict: 'match', defectId: 'orders-3' })],
    ['have two decisions', (line: object) => [line, line]],
    ['is not valid', (line: object) => ({ ...line, verdict: 'maybe' })],
  ])('rejects a decision that %s', async (message, change) => {
    const { runId } = await run();
    saveDecisions(runId);
    const [first] = store.readDecisions(store.read(runId).run);
    const lines = [change(first!)].flat().map((line) => JSON.stringify(line));
    writeFileSync(store.decisionsPath(runId), lines.join('\n'));
    await expect(evaluate('score', SMOKE, runId)).rejects.toThrow(message);
  });
});

describe('FR-EVAL-003: invalid input is rejected before the model is model.asked', () => {
  const start = (dataset: string, ...more: string[]) =>
    evaluate('run', dataset, '--partition', 'smoke', '--experiment', 'E', '--model', 'm', ...more);

  it.each([
    ['cases.jsonl', '"partition": "smoke"', '"partition": "development"', 'related, but in different partitions'],
    ['cases.jsonl', '"caseId": "orders"', '"caseId": "average"', 'The case average exists twice'],
    ['cases.jsonl', '"license": ', '"licence": ', 'line 1 is not valid'],
    ['cases.jsonl', '{"caseId"', '{caseId', 'line 1 is not valid JSON'],
    ['cases.jsonl', ', "hosted-evaluation"', '', 'must not be sent to a hosted model: submit-unconfirmed'],
    ['labels.jsonl', '{"caseId": "average"', '{"caseId": "other"', 'average has no labels'],
    ['labels.jsonl', '"defectId": "orders-2"', '"defectId": "orders-1"', 'The reference defect orders-1 exists twice'],
    ['labels.jsonl', '"startLine": 9, "endLine": 11', '"startLine": 9, "endLine": 99', 'orders-2 points to lines'],
    ['labels.jsonl', '"path": "src/submit.ts"', '"path": "src/gone.ts"', 'submit-confirmed-1 points to lines'],
    ['workspaces/orders/files/src/orders.ts', 'floor', 'ceil', 'The files of orders do not have the recorded checksum'],
    ['workspaces/orders/change.json', '"added"', '"modified"', 'The files of orders do not have the recorded checksum'],
  ])('%s with %s replaced', async (file, old, replacement, message) => {
    const dataset = changeDataset(file, (content) => {
      expect(content).toContain(old);
      return content.replace(old, replacement);
    });
    await expect(start(dataset)).rejects.toThrow(message);
    expect(model.asked).toEqual([]);
  });

  it('finds the same change under two names', async () => {
    const copy = changeDataset('cases.jsonl', (cases) => {
      const orders = cases.split('\n').find((line) => line.includes('"orders"'))!;
      return `${cases}${orders.replace('"caseId": "orders"', '"caseId": "copy"').replace('"group": "orders"', '"group": "other"')}\n`;
    });
    const workspaces = join(copy, 'workspaces');
    cpSync(join(workspaces, 'orders'), join(workspaces, 'copy'), { recursive: true });
    await expect(start(copy)).rejects.toThrow('orders and copy are the same change.');
  });

  it('needs labels from a person outside the smoke partition', () => {
    const toDevelopment = (cases: string) => cases.replaceAll('"smoke"', '"development"');
    const copy = changeDataset('cases.jsonl', toDevelopment);
    expect(() => readDataset(copy, 'development')).toThrow('average has no labels from a person.');
    expect(() => readDataset(copy, 'final')).toThrow('The partition "final" has no cases.');
  });

  it('needs criteria for a final evaluation', async () => {
    await expect(run({ partition: 'final' })).rejects.toThrow('needs criteria');
    const file = join(directory, 'criteria.json');
    writeFileSync(file, '{"minimumPrecision": 80}');
    await expect(start(SMOKE, '--criteria', file)).rejects.toThrow('criteria.json is not valid');
    expect(model.asked).toEqual([]);
  });

  it.each([
    [['run', SMOKE, '--partition', 'all'], '--partition must be one of'],
    [['run', SMOKE, '--partition', 'smoke'], '--experiment is required'],
    [['validate', SMOKE, '--unknown'], 'Usage:'],
    [['compare', SMOKE, 'one'], 'Usage:'],
    [[], 'Usage:'],
  ])('%j', async (args, message) => {
    await expect(evaluate(...args)).rejects.toThrow(message);
  });

  it('does not follow a link out of the workspace', () => {
    const copy = changeDataset('dataset.json', (content) => content);
    symlinkSync(join(copy, 'labels.jsonl'), join(copy, 'workspaces/orders/files/src/labels.jsonl'));
    const { contents, revision } = openWorkspace(copy, 'orders');
    expect([...contents.keys()]).toEqual(['src/db.ts', 'src/orders.ts']);
    expect([...revision.sizes.keys()]).toEqual(['src/db.ts', 'src/orders.ts']);
  });

  it('accepts the smoke dataset', async () => {
    const { status, text } = await evaluate('validate', SMOKE, '--partition', 'smoke');
    expect(status).toBe(0);
    expect(text).toBe('Version smoke-1 is valid: 5 cases with 5 defects, 1 of them critical.');
  });
});

/** Build a finished run with one case, so that the arithmetic can be checked alone. */
function scored(
  counts: { matched?: number; refuted?: number; missed?: number },
  change: Partial<Run> = {},
  critical = false,
) {
  const { matched = 0, refuted = 0, missed = 0 } = counts;
  const location = { path: 'a.ts', startLine: 1, endLine: 1 };
  const defects = Array.from({ length: matched + missed }, (_, i): ReferenceDefect => ({
    ...{ defectId: `d${i}`, severity: critical ? 'critical' : 'high', location },
    ...{ rootCause: 'It.', trigger: 'Always.', impact: 'It fails.' },
  }));
  const findings = Array.from({ length: matched + refuted }, (_, i) => ({
    ...{ kind: 'defect', findingId: `f${i}`, bundle: 'b', outcome: 'unverified', evidence: [], question: null },
    ...{ assessments: 0, firstVerdict: null, checks: null, duplicateOf: null, candidate: defect('a.ts', 1, 'high', `Claim ${i}`) },
  })) as RecordedFinding[];
  const decisions = findings.map(({ findingId }, i): Decision => {
    const common = { findingId, decidedBy: 'human', rationale: 'Fixture.', hasSupportingEvidence: true } as const;
    return i < matched ? { ...common, verdict: 'match', defectId: `d${i}` } : { ...common, verdict: 'refuted' };
  });
  const dataset = {
    ...{ directory: '', version: 'v1', checksum: 'c', labelsChecksum: 'l' },
    cases: [{ caseId: 'one', language: 'python' } as EvaluationCase],
    labels: new Map([['one', { caseId: 'one', labelledBy: 'human', labelledAt: '2026-12-28', defects }]]),
    provisional: [] as string[],
  } satisfies Dataset;
  const run = {
    ...{
      runId: 'r',
      experimentId: 'E',
      status: 'complete',
      candidatesFrom: null,
      criteria: null,
      scoringRules: 'scoring-1',
    },
    dataset: { version: 'v1', checksum: 'c', labelsChecksum: 'l', partition: 'development', caseIds: ['one'] },
    configuration: { verification: 'none', model: 'm', prompts: {} },
    environment: {},
    ...change,
  } as Run;
  const result: CaseResult = {
    ...{ caseId: 'one', status: 'complete', failure: null, usage: [{ stage: 'candidates', ...usage() }], retries: 0 },
    ...{ seconds: 2, filesTotal: 1, filesReviewed: 1, gaps: [], unsupported: 0, findings },
  };
  return { run, dataset, result, decisions, report: scoreRun(dataset, { run, results: [result] }, null, decisions) };
}

describe('FR-EVAL-003: arithmetic', () => {
  it('gives 75% precision, 60% recall, and an F1 of about 66.7% for the scoring fixture', () => {
    const { scores } = scored({ matched: 3, refuted: 1, missed: 2 }).report;
    expect(scores).toMatchObject({
      precision: { value: 0.75 },
      recall: { value: 0.6 },
      criticalRecall: { value: null },
    });
    expect(scores.f1).toBeCloseTo(0.6667, 4);
  });

  it('reports measures without a denominator as unavailable', () => {
    const { scores, resources } = scored({ missed: 1 }).report;
    expect(scores).toMatchObject({
      precision: { value: null },
      recall: { value: 0 },
      f1: null,
      duplicates: { value: null },
    });
    expect(resources.costPerValidFinding).toBeNull();
    expect(scored({ refuted: 1 }).report.scores).toMatchObject({
      precision: { value: 0 },
      recall: { value: null },
      f1: null,
    });
    expect(scored({ refuted: 1, missed: 1 }).report.scores.f1).toBe(0);
  });
});

describe('NFR-AI-003: what the scores contain', () => {
  const { run, dataset, result, decisions } = scored({ matched: 1 });

  it.each([
    [1, 'a.ts', 1, 1],
    [1, 'a.ts', 1, 3],
    [0, 'a.ts', 2, 3],
    [0, 'b.ts', 1, 1],
  ])('counts %i correct location for %s, lines %i to %i', (count, path, startLine, endLine) => {
    const [finding] = structuredClone(result.findings);
    finding!.candidate.location = { path, startLine, endLine };
    const { scores } = scoreRun(dataset, { run, results: [{ ...result, findings: [finding!] }] }, null, decisions);
    expect(scores.quality.location).toMatchObject({ count, of: 1 });
    // Another line does not rule out a match that a person confirmed.
    expect(scores.detected).toBe(1);
  });

  it('counts a claim that ends before the defect as another location', () => {
    const labels = structuredClone(dataset.labels);
    labels.get('one')!.defects[0]!.location = { path: 'a.ts', startLine: 5, endLine: 6 };
    const { scores } = scoreRun({ ...dataset, labels }, { run, results: [result] }, null, decisions);
    expect(scores.quality.location.count).toBe(0);
  });

  it('is incomplete if a true report shows that the labels miss a defect', () => {
    const { findingId, decidedBy, rationale, hasSupportingEvidence } = decisions[0]!;
    const missing = { findingId, decidedBy, rationale, hasSupportingEvidence, verdict: 'missing-reference' } as const;
    const report = scoreRun(dataset, { run, results: [result] }, null, [missing]);
    expect(report.problems).toEqual(['True reports that the labels do not have: f0']);
    expect(report.scores).toMatchObject({ refuted: 0, precision: { value: null } });
  });

  it('adds the time of the candidates, and has no cost if a part of it is unknown', () => {
    const saved = { run, results: [result] };
    expect(scoreRun(dataset, saved, saved, decisions).resources.latency).toEqual({ median: 4, p95: 4 });
    const unknown = { ...result, usage: result.usage.map((one) => ({ ...one, cost: null })) };
    const { resources } = scoreRun(dataset, { run, results: [unknown] }, saved, decisions);
    expect(resources).toMatchObject({
      cost: null,
      costPerPullRequest: null,
      costPerValidFinding: null,
      inputTokens: 200,
    });
  });
});

describe('FR-EVAL-004 and NFR-AI-002: comparison', () => {
  const criteria: Criteria = {
    ...{ minimumPrecision: 0.7, minimumRecall: 0.5, minimumCriticalRecall: 0.5 },
    ...{ minimumCases: 1, minimumDefects: 2, minimumCriticalDefects: 2 },
  };
  const scores = (matched: number, refuted: number, missed: number) =>
    scored({ matched, refuted, missed }, {}, true).report.scores;

  it('shows an increase from 70% to 75% as 5 percentage points', () => {
    const { differences } = compareRuns(scored({ matched: 7, refuted: 3 }), scored({ matched: 3, refuted: 1 }));
    expect(differences[0]).toMatchObject({ name: 'Precision', unit: 'points', baseline: 0.7, candidate: 0.75 });
    expect(differences[0]!.change).toBeCloseTo(0.05);
    // Neither run has a critical defect.
    expect(differences[2]).toMatchObject({ name: 'Critical recall', change: null });
  });

  const dataset = scored({}).run.dataset;
  it.each<[string, Partial<Run>]>([
    ['different versions', { dataset: { ...dataset, version: 'v2' } }],
    ['different partitions', { dataset: { ...dataset, partition: 'final' } }],
    ['different cases', { dataset: { ...dataset, caseIds: ['one', 'two'] } }],
    ['labels of the cases', { dataset: { ...dataset, labelsChecksum: 'other' } }],
    ['different scoring rules', { scoringRules: 'scoring-0' }],
    ['different criteria', { criteria }],
  ])('withholds the comparison of %s', (message, change) => {
    const comparison = compareRuns(scored({ matched: 1 }), scored({ matched: 1 }, change));
    expect(comparison.obstacles.join()).toContain(message);
    expect(comparison).toMatchObject({ differences: [], decision: { result: 'inconclusive' } });
  });

  it('withholds the comparison of an incomplete run', () => {
    const incomplete: { run: Run; report: Report } = scored({ matched: 1 });
    incomplete.report.problems.push('Failed cases: one');
    expect(compareRuns(scored({ matched: 1 }), incomplete)).toMatchObject({
      obstacles: ['r is incomplete. Failed cases: one'],
      differences: [],
    });
  });

  it('uses decisions of a model during development, but not for the quality or a final result', () => {
    const { run, dataset, result, decisions } = scored({ matched: 1, refuted: 1 }, { criteria });
    const byModel = decisions.map((one, i): Decision => (i === 0 ? { ...one, decidedBy: 'model' } : one));
    const report = scoreRun(dataset, { run, results: [result] }, null, byModel);
    expect(report.scores.precision).toMatchObject({ count: 1, of: 2 });
    expect(report.provisional).toEqual(['PROVISIONAL. A model decided about 1 of 2 reports.']);
    expect(compareRuns({ run, report }, { run, report }).decision).toEqual({
      result: 'inconclusive',
      reasons: report.provisional,
    });
    for (const partition of ['final', 'smoke'] as const) {
      const other = { ...run, dataset: { ...run.dataset, partition } };
      const score = () => scoreRun(dataset, { run: other, results: [result] }, null, byModel);
      expect(score).toThrow('decisions that no person made');
    }
  });

  it('replaces a decision of a model with that of a person, in any order', async () => {
    const saved = await run();
    const common = { rationale: 'Read it.', hasSupportingEvidence: null, verdict: 'refuted' } as const;
    store.addDecision(saved.runId, { ...common, findingId: 'one', decidedBy: 'human' });
    store.addDecision(saved.runId, { ...common, findingId: 'one', decidedBy: 'model' });
    store.addDecision(saved.runId, { ...common, findingId: 'two', decidedBy: 'model' });
    const found = store.readDecisions(saved).map(({ findingId, decidedBy }) => [findingId, decidedBy]);
    expect(found).toEqual([
      ['one', 'human'],
      ['two', 'model'],
    ]);
  });

  it('never decides about quality with labels that no person has checked', () => {
    const before = scored({ matched: 3, refuted: 1, missed: 1 }, { criteria }, true);
    const after = scored({ matched: 3, missed: 1 }, { criteria }, true);
    expect(compareRuns(before, after).decision.result).toBe('passed');
    const dataset = { ...after.dataset, provisional: ['one'] };
    const report = scoreRun(dataset, { run: after.run, results: [after.result] }, null, after.decisions);
    const notice = 'PROVISIONAL. No person has checked the labels of 1 cases: one.';
    expect(showReport(after.run, report)).toContain(notice);
    expect(showReport(after.run, after.report)).not.toContain('PROVISIONAL');
    const { obstacles, differences, decision } = compareRuns(before, { run: after.run, report });
    expect(obstacles).toEqual([]);
    expect(differences).not.toEqual([]);
    expect(decision).toEqual({ result: 'inconclusive', reasons: [notice] });
  });

  it.each([
    ['passed', scores(3, 1, 1), scores(3, 0, 1), criteria, ''],
    ['failed', scores(3, 0, 1), scores(3, 1, 1), criteria, 'Precision is lower than in the baseline.'],
    ['failed', scores(4, 4, 0), scores(3, 0, 1), criteria, 'Recall is lower than in the baseline.'],
    ['failed', scores(1, 1, 1), scores(2, 1, 0), criteria, 'Precision is below its minimum.'],
    ['inconclusive', scores(1, 0, 0), scores(1, 0, 0), criteria, 'Critical reference defects: 1'],
    ['inconclusive', scores(3, 0, 0), scores(3, 0, 0), null, 'The run has no criteria.'],
    ['inconclusive', scores(3, 1, 0), scores(0, 0, 3), criteria, 'Precision is unavailable.'],
    ['inconclusive', scores(0, 0, 3), scores(3, 0, 0), criteria, 'Precision of the baseline is unavailable.'],
  ])('is %s', (result, before, after, limits, reason) => {
    const decision = decide(before, after, limits);
    expect(decision.result).toBe(result);
    expect(decision.reasons.join()).toContain(reason);
  });
});

describe('experiments.md 1.3: only people decide outside the smoke partition', () => {
  it('rejects a made-up decision about a real case', () => {
    const { run, dataset, result, decisions } = scored({ matched: 1 });
    const madeUp = decisions.map((one): Decision => ({ ...one, decidedBy: 'fixture' }));
    expect(() => scoreRun(dataset, { run, results: [result] }, null, madeUp)).toThrow('decisions that no person made');
  });
});
