import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Audit } from '../src/evaluation/audit.js';
import { main } from '../src/evaluation/cli.js';
import { type Dataset, readDataset, type ReferenceDefect } from '../src/evaluation/dataset.js';
import { findReports } from '../src/evaluation/find-references.js';
import { concludeAnswer } from '../src/evaluation/judge-prompt.js';
import { judgeReports } from '../src/evaluation/judge.js';
import { runDataset } from '../src/evaluation/run-dataset.js';
import { type Judgment, type Run, RunStore } from '../src/evaluation/run-record.js';
import { InferenceError, TransientInferenceError, UnusableAnswerError } from '../src/inference/inference-client.js';
import { ScriptedModel, usage } from './fixtures/scripted-model.js';

// Starting the linters takes most of a second for each case. lint.spec.ts tests them.
vi.mock('../src/context/lint.js', () => ({ lintChange: async () => [] }));

const SMOKE = 'evaluation/smoke';
const { signal } = new AbortController();

let directory: string;
let runs: string;
let store: RunStore;
let model: ScriptedModel;
/** A run with seven reports. */
let run: Run;

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), 'evaluation-'));
  runs = join(directory, 'runs');
  store = new RunStore(runs);
  model = new ScriptedModel();
  run = await start();
  model.asked = [];
});
afterEach(() => rmSync(directory, { recursive: true }));

const start = (candidatesFrom?: string) => {
  const dataset = readDataset(SMOKE, 'smoke');
  const request = {
    dataset,
    partition: 'smoke',
    experimentId: 'E',
    model: 'm',
    criteria: null,
    candidatesFrom,
  } as const;
  return runDataset(store, { ...request, client: model, wait: async () => {} }, signal);
};

/** Run a command, and answer its questions in order. */
async function evaluate(args: string[], answers: string[] = []) {
  const lines: string[] = [];
  const questions = [...answers];
  const prompt = async (question: string) => {
    lines.push(question);
    return questions.shift() ?? null;
  };
  const surroundings = { print: (text: string) => lines.push(text), client: model, prompt };
  const status = await main([...args, '--runs', runs], { OPENROUTER_API_KEY: 'key' }, signal, surroundings);
  return { status, text: lines.join('\n'), unused: questions.length };
}

const findingId = (caseId: string, position: number) =>
  store.read(run.runId).results.find((result) => result.caseId === caseId)!.findings[position]!.findingId;

/** Of the reports in the order of the cases: four about the orders, then one for each Submit scenario. */
const ANSWERS = [
  ...['1', 'Both blame the missing owner check.', 'y'],
  ...['2', 'The empty list.', 'n'],
  ...['1', 'The same missing check.', ''],
  ...['r', 'The page size is a constant.', 'y'],
  ...['1', 'The guard.', 'y'],
  ...['r', 'The rule is unknown.', ''],
  ...['r', 'The rule asks for it.', 'y'],
];

describe('experiments.md 1.2: rule-based search', () => {
  async function search(change: (labels: ReferenceDefect[]) => void, files: Record<string, string> = {}) {
    const copy = join(directory, 'dataset');
    cpSync(SMOKE, copy, { recursive: true });
    for (const [path, content] of Object.entries(files)) {
      writeFileSync(join(copy, 'workspaces/orders/files', path), content);
    }
    const dataset: Dataset = { ...readDataset(SMOKE, 'smoke'), directory: copy };
    change(dataset.labels.get('orders')!.defects);
    const reports = await findReports(dataset, store.read(run.runId), signal);
    return (position: number) => {
      const { plausible, others } = reports.find(({ finding }) => finding.findingId === findingId('orders', position))!;
      const found = plausible.map(({ defect, reasons }) => [defect.defectId, reasons]);
      return { found: Object.fromEntries(found), others: others.map(({ defectId }) => defectId) };
    };
  }

  it('offers defects of the same file, whatever their lines are', async () => {
    const reportAt = await search(() => {});
    // The report is about line 5, and the defects about lines 4 to 6, 9 to 11, and 14 to 16.
    expect(reportAt(0)).toEqual({
      found: { 'orders-1': ['same lines', 'both name orderId'], 'orders-2': ['same file'], 'orders-3': ['same file'] },
      others: [],
    });
    // Line 15 is behind the first two.
    expect(Object.values(reportAt(3).found)).toEqual([
      ['same file'],
      ['same file'],
      ['same lines', 'both name pageSize'],
    ]);
    expect(reportAt(2).found['orders-1']).toEqual(['same lines', 'both name deleteOrder, userId, orderId']);
  });

  it('follows imports and names to other files, and lists the rest separately', async () => {
    const elsewhere = { path: 'src/other.ts', startLine: 1, endLine: 1 };
    const reportAt = await search(
      ([first, second, third]) => {
        first!.location = { path: 'src/db.ts', startLine: 2, endLine: 2 };
        second!.location = elsewhere;
        second!.rootCause = 'Nobody calls deleteOrder with the right user.';
        third!.location = elsewhere;
      },
      { 'src/other.ts': 'export {};\n' },
    );
    expect(reportAt(2)).toEqual({
      found: { 'orders-1': ['linked files'], 'orders-2': ['both name deleteOrder'] },
      others: ['orders-3'],
    });
    expect(reportAt(1)).toEqual({ found: { 'orders-1': ['linked files'] }, others: ['orders-2', 'orders-3'] });
  });

  it('leaves out failed cases, refuted and repeated claims, and advisories', async () => {
    const verified = store.read((await start(run.runId)).runId);
    const results = verified.results.map((one) =>
      one.caseId === 'orders' ? { ...one, status: 'failed' as const } : one,
    );
    const dataset = readDataset(SMOKE, 'smoke');
    const claims = async (saved: typeof verified) =>
      (await findReports(dataset, saved, signal)).map(({ finding }) => finding.findingId);
    // The third claim repeats the first one.
    expect(await claims(verified)).toEqual([
      ...[0, 1].map((i) => findingId('orders', i)),
      findingId('submit-confirmed', 0),
    ]);
    expect(await claims({ ...verified, results })).toEqual([findingId('submit-confirmed', 0)]);
  });

  it('lists the pairs without asking a model', async () => {
    const { status, text } = await evaluate(['judge', SMOKE, run.runId]);
    expect(status).toBe(0);
    expect(text).toMatch(/^orders\/\w+\/0 and orders-1: same lines, both name orderId$/m);
    expect(text).toContain('7 reports, 13 questions for a judge.');
    expect(model.asked).toEqual([]);
    expect(store.readJudgments(run.runId)).toEqual([]);
  });
});

describe('experiments.md 1.2: semantic judge', () => {
  const judge = async (options: Partial<Parameters<typeof judgeReports>[1]> = {}, stop = signal) => {
    const dataset = readDataset(SMOKE, 'smoke');
    const reports = await findReports(dataset, store.read(run.runId), signal);
    const { labelsChecksum } = dataset;
    const request = {
      run,
      reports,
      labelsChecksum,
      model: 'lab/judge',
      client: model,
      wait: async () => {},
      ...options,
    };
    return judgeReports(store, request, stop);
  };

  it.each([
    ['match', 'yes', 'yes', 'yes', 'yes'],
    ['distinct', 'yes', 'no', 'yes', 'yes'],
    ['distinct', 'yes', 'unclear', 'yes', 'no'],
    ['undecided', 'unclear', 'yes', 'yes', 'yes'],
  ] as const)('concludes "%s" from %s, %s, %s, %s', (result, location, rootCause, trigger, impact) => {
    expect(concludeAnswer({ rationale: '', location, rootCause, trigger, impact })).toBe(result);
  });

  it('saves every answer and its cost, but does not show the answers', async () => {
    const { status, text } = await evaluate(['judge', SMOKE, run.runId, '--model', 'lab/judge']);
    expect(status).toBe(0);
    expect(model.asked).toHaveLength(13);
    expect(text).toContain('is complete. 13 pairs were answered for $0.1300.');
    expect(text).not.toMatch(/orders|match|distinct/);

    const [saved, ...more] = store.readJudgments(run.runId);
    expect(more).toEqual([]);
    expect(saved).toMatchObject({
      ...{ status: 'complete', model: 'lab/judge', promptVersion: 'judge-1', searchRules: 'search-1' },
      labelsChecksum: run.dataset.labelsChecksum,
    });
    expect(saved!.usage).toHaveLength(13);
    expect(saved!.pairs.slice(0, 2)).toMatchObject([
      {
        findingId: findingId('orders', 0),
        defectId: 'orders-1',
        result: 'match',
        answer: { rationale: 'The same line.' },
      },
      { findingId: findingId('orders', 0), defectId: 'orders-2', result: 'distinct', answer: { rootCause: 'no' } },
    ]);
    // Suggestions are no decisions, so nothing can be scored yet.
    expect((await evaluate(['score', SMOKE, run.runId])).status).toBe(2);
  });

  it('sees the code and both descriptions, but neither severity nor outcome', async () => {
    await judge();
    const [first] = model.asked;
    expect(first).toContain(' 5 |   await db.orders.delete(orderId);');
    expect(first).toContain('"claim":"Anyone can delete an order."');
    expect(first).toContain('"rootCause":"The owner of the order is not checked."');
    for (const hidden of ['critical', 'severity', 'unverified', 'orders-1']) expect(first).not.toContain(hidden);
  });

  it('hides credentials, and shows only the lines around both places', async () => {
    const dataset = readDataset(SMOKE, 'smoke');
    const [report] = await findReports(dataset, store.read(run.runId), signal);
    const lines = Array.from({ length: 200 }, (_, i) => `line${i + 1};`).join('\n');
    const sources = new Map([['src/orders.ts', lines]]);
    await judge({ reports: [{ ...report!, input: { ...report!.input, sources } }] });
    expect(model.asked[0]).toContain(' 45 | line45;\n');
    const [distant] = report!.plausible;
    const defect = { ...distant!.defect, location: { path: 'src/orders.ts', startLine: 150, endLine: 150 } };
    const gone = { ...distant!.defect, location: { path: 'src/gone.ts', startLine: 1, endLine: 1 } };
    const plausible = [defect, gone].map((one) => ({ defect: one, reasons: ['same file'] }));
    await judge({ reports: [{ ...report!, plausible, input: { ...report!.input, sources } }] });
    const [, second] = model.asked.slice(-2);
    expect(model.asked.at(-2)).toMatch(/45 \| line45;\n\.\.\.\n 110 \| line110;/);
    expect(second).toContain('=== Not available ===\n"src/gone.ts"');
    expect(model.asked[0]).toMatch(/\.\.\.\n\n=== Report ===/);
    expect(model.asked[0]).not.toContain('line100;');

    // The workspace is read like the change of a real review.
    const copy = join(directory, 'dataset');
    cpSync(SMOKE, copy, { recursive: true });
    const secret = `ghp_${'aB3dE5fG7h'.repeat(4).slice(0, 36)}`;
    writeFileSync(join(copy, 'workspaces/orders/files/src/orders.ts'), `const token = '${secret}';\n`);
    const reports = await findReports({ ...dataset, directory: copy }, store.read(run.runId), signal);
    model.asked = [];
    await judge({ reports });
    expect(model.asked[0]).toContain('[REDACTED]');
    expect(model.asked.join()).not.toContain(secret);
  });

  it('retries a failure that may pass, and keeps the others visible', async () => {
    model.failures = {
      'Anyone can delete': [new TransientInferenceError('Timeout')],
      'wrongly blocks': [new UnusableAnswerError(usage())],
      'rounded down': [new InferenceError('HTTP 400')],
    };
    const { status, pairs, usage: paid } = await judge();
    expect(status).toBe('incomplete');
    expect(pairs).toHaveLength(13);
    expect(pairs.filter(({ result }) => result === 'failed')).toHaveLength(2);
    // The useless answer was paid for. The rejected question was not.
    expect(paid).toHaveLength(12);
    expect(model.asked).toHaveLength(14);

    model.failures = { 'Anyone can delete': Array.from({ length: 9 }, () => new TransientInferenceError('Timeout')) };
    model.asked = [];
    expect((await judge()).status).toBe('incomplete');
    expect(model.asked).toHaveLength(10 + 9);
  });

  it('keeps the answers it has when it is stopped', async () => {
    const stop = new AbortController();
    const client = {
      ask: async (question: Parameters<ScriptedModel['ask']>[0]) => {
        if (model.asked.length === 4) {
          stop.abort();
          throw new Error('Aborted');
        }
        return model.ask(question);
      },
    };
    const { status } = await judge({ client: client as ScriptedModel }, stop.signal);
    expect(status).toBe('incomplete');
    expect(store.readJudgments(run.runId)).toMatchObject([{ status: 'incomplete', pairs: { length: 6 } }]);
    expect(store.readJudgments(run.runId)[0]!.pairs.map(({ failure }) => failure)).toContain('stopped');
  });

  it('does not send code whose source does not allow it', async () => {
    const copy = join(directory, 'dataset');
    cpSync(SMOKE, copy, { recursive: true });
    const cases = readFileSync(join(copy, 'cases.jsonl'), 'utf8').replaceAll(', "hosted-evaluation"', '');
    writeFileSync(join(copy, 'cases.jsonl'), cases);
    await expect(evaluate(['judge', copy, run.runId, '--model', 'm'])).rejects.toThrow('must not be sent');
    expect(model.asked).toEqual([]);
  });
});

describe('experiments.md 1.2: decisions of a person', () => {
  it('asks about each report, and gives a complete score', async () => {
    const { status, text, unused } = await evaluate(['decide', SMOKE, run.runId], ANSWERS);
    expect([status, unused]).toEqual([0, 0]);
    expect(text).toContain('Report 1 of 7, case orders, src/orders.ts:5\nFiles: ');
    expect(text).toContain(
      '1. src/orders.ts:4-6 (same lines, both name orderId)\n   Cause: The owner of the order is not checked.',
    );
    expect(text).toContain('This case has no known defects.');
    expect(text).toContain('7 of 7 reports have a decision');
    const decisions = store.readDecisions(run);
    expect(decisions.slice(0, 4)).toMatchObject([
      { verdict: 'match', defectId: 'orders-1', decidedBy: 'human', hasSupportingEvidence: true },
      { verdict: 'match', defectId: 'orders-2', hasSupportingEvidence: false },
      { verdict: 'match', defectId: 'orders-1', hasSupportingEvidence: null },
      { verdict: 'refuted', rationale: 'The page size is a constant.' },
    ]);
    expect((await evaluate(['score', SMOKE, run.runId])).status).toBe(0);
  });

  it('does not reveal what a judge or a check said', async () => {
    const verified = await start(run.runId);
    await evaluate(['judge', SMOKE, run.runId, '--model', 'lab/judge']);
    // The claims before the verification are decided, also those that the verification removed.
    const { text } = await evaluate(['decide', SMOKE, verified.runId], ANSWERS);
    expect(text).toContain('Report 1 of 7');
    expect(text).not.toMatch(/The same line|Another mistake|Decides it|unresolved|distinct/);
    expect(store.readDecisions(verified)).toHaveLength(7);
    expect(existsSync(store.decisionsPath(verified.runId))).toBe(false);
  });

  it('asks a person again about a decision of a model, without naming it', async () => {
    const rationale = 'Said by a model.';
    const common = { decidedBy: 'model', rationale, hasSupportingEvidence: null, verdict: 'refuted' } as const;
    store.addDecision(run.runId, { ...common, findingId: findingId('orders', 0) });
    const { text } = await evaluate(['decide', SMOKE, run.runId], ANSWERS);
    expect(text).toContain('Report 1 of 7');
    expect(text).not.toContain(rationale);
    expect(store.readDecisions(run)).toHaveLength(7);
    expect(store.readDecisions(run).every(({ decidedBy }) => decidedBy === 'human')).toBe(true);
  });

  it('continues where it stopped, also after a manual edit', async () => {
    const first = await evaluate(['decide', SMOKE, run.runId], [...ANSWERS.slice(0, 3), 's', 'x', '9', 'q']);
    expect(first.status).toBe(2);
    expect(first.text.match(/Please choose/g)).toHaveLength(2);
    expect(store.readDecisions(run)).toHaveLength(1);
    const file = store.decisionsPath(run.runId);
    writeFileSync(file, readFileSync(file, 'utf8').trimEnd());

    // An empty reason is asked again. An end of the input saves nothing half-finished.
    const second = await evaluate(['decide', SMOKE, run.runId], ['m', ' ', 'It is true.', 'y', '1', 'Why']);
    expect(second.text).toContain('Report 1 of 6');
    expect(second.text).toContain('2 of 7 reports have a decision');
    expect(store.readDecisions(run)).toMatchObject([{ defectId: 'orders-1' }, { verdict: 'missing-reference' }]);
  });

  it('keeps a claim from controlling the terminal', async () => {
    const file = join(runs, run.runId, 'cases.jsonl');
    const claim = JSON.stringify('Anyone\u001b[2J can\u202e delete').slice(1, -1);
    writeFileSync(file, readFileSync(file, 'utf8').replace('Anyone can delete', claim));
    const { text } = await evaluate(['decide', SMOKE, run.runId], []);
    expect(text).toContain('Claim: Anyone [2J can  delete');
  });

  it('needs a terminal and the same cases', async () => {
    await expect(main(['decide', SMOKE, run.runId, '--runs', runs], {}, signal, {})).rejects.toThrow(
      'needs a terminal',
    );
    const dataset = { ...readDataset(SMOKE, 'smoke'), checksum: 'other' };
    await expect(findReports(dataset, store.read(run.runId), signal)).rejects.toThrow('used other cases');
  });
});

describe('experiments.md 1.3: check of the judge', () => {
  const audit = async (...runIds: string[]) => {
    const { status, text } = await evaluate(['audit', SMOKE, ...runIds, '--json']);
    return { status, audits: JSON.parse(text) as Audit[] };
  };

  it('counts errors against the decisions of a person', async () => {
    await evaluate(['judge', SMOKE, run.runId, '--model', 'lab/judge']);
    expect(await audit(run.runId)).toMatchObject({ status: 2, audits: [{ pairs: 0, falseMatches: { value: null } }] });

    await evaluate(['decide', SMOKE, run.runId], ANSWERS);
    const { status, audits } = await audit(run.runId);
    expect(status).toBe(0);
    expect(audits).toEqual([
      {
        ...{ model: 'lab/judge', promptVersion: 'judge-1', searchRules: 'search-1', pairs: 13, failed: 0 },
        falseMatches: { value: 0.25, count: 1, of: 4 },
        missedMatches: { value: 0.125, count: 1, of: 8 },
        undecided: { value: 1 / 13, count: 1, of: 13 },
        notFound: { value: 0, count: 0, of: 4 },
        disagreements: [
          {
            ...{ findingId: findingId('orders', 3), defectId: 'orders-3', judge: 'The same line.' },
            person: 'The page size is a constant.',
          },
          {
            ...{ findingId: findingId('orders', 2), defectId: 'orders-1', judge: 'Another mistake.' },
            person: 'The same missing check.',
          },
        ],
      },
    ]);
    const { text } = await evaluate(['audit', SMOKE, run.runId]);
    expect(text).toContain('False matches          25.0% (1 of 4)');
  });

  it('uses the newest answers of each judge, and adds up several runs', async () => {
    await evaluate(['decide', SMOKE, run.runId], ANSWERS);
    const judged = (judgmentId: string, change: Partial<Judgment>) => {
      const pair = { findingId: findingId('orders', 0), defectId: 'orders-1', answer: null, failure: null };
      store.saveJudgment({
        ...{ judgmentId, runId: run.runId, status: 'complete', startedAt: '2026-12-28T00:00:00.000Z' },
        ...{
          labelsChecksum: run.dataset.labelsChecksum,
          model: 'one',
          promptVersion: 'judge-1',
          searchRules: 'search-1',
        },
        ...{ pairs: [{ ...pair, result: 'match' }], usage: [], ...change },
      });
    };
    // The name of the older one comes last.
    judged('b', { pairs: [] });
    judged('a', { startedAt: '2026-12-28T01:00:00.000Z' });
    judged('c', { model: 'two' });
    judged('d', { model: 'three', labelsChecksum: 'older labels' });
    judged('e', { model: 'two', promptVersion: 'judge-0' });
    const { audits } = await audit(run.runId);
    expect(audits.map((one) => `${one.model} ${one.promptVersion} ${one.pairs}`).sort()).toEqual([
      'one judge-1 1',
      'two judge-0 1',
      'two judge-1 1',
    ]);
    // The search did not offer three of the four matches of the person in this judgment.
    expect(audits[0]!.notFound).toMatchObject({ count: 3, of: 4 });

    // A verified run has the decisions of its candidates, so it counts only once.
    const verified = await start(run.runId);
    expect((await audit(run.runId, verified.runId)).audits).toEqual(audits);

    const other = await start();
    const reported = store.read(other.runId).results.find(({ caseId }) => caseId === 'orders')!.findings[0]!;
    const own = { findingId: reported.findingId, rationale: 'It.', hasSupportingEvidence: null } as const;
    store.addDecision(other.runId, { ...own, verdict: 'refuted', decidedBy: 'human' });
    store.saveJudgment({
      ...store.readJudgments(run.runId).find(({ judgmentId }) => judgmentId === 'a')!,
      runId: other.runId,
    });
    const both = (await audit(run.runId, other.runId)).audits.find((one) => one.model === 'one')!;
    expect(both.falseMatches).toMatchObject({ count: 1, of: 2 });
  });

  it('counts failed questions separately, and needs the current cases', async () => {
    model.failures = { 'Anyone can delete': [new InferenceError('HTTP 400')] };
    expect((await evaluate(['judge', SMOKE, run.runId, '--model', 'lab/judge'])).status).toBe(2);
    await evaluate(['decide', SMOKE, run.runId], ANSWERS);
    expect((await audit(run.runId)).audits).toMatchObject([{ pairs: 12, failed: 1, notFound: { count: 0 } }]);

    const copy = join(directory, 'dataset');
    cpSync(SMOKE, copy, { recursive: true });
    writeFileSync(
      join(copy, 'cases.jsonl'),
      readFileSync(join(copy, 'cases.jsonl'), 'utf8').replace('head-1', 'head-2'),
    );
    await expect(evaluate(['audit', copy, run.runId])).rejects.toThrow('used other cases');
  });

  it('ignores decisions that no person made', async () => {
    await evaluate(['judge', SMOKE, run.runId, '--model', 'lab/judge']);
    const own = { findingId: findingId('orders', 0), rationale: 'It.', hasSupportingEvidence: null } as const;
    store.addDecision(run.runId, { ...own, verdict: 'refuted', decidedBy: 'fixture' });
    expect((await audit(run.runId)).audits).toMatchObject([{ pairs: 0 }]);
  });
});
