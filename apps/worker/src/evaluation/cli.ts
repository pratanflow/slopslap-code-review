import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { ConfigError, requireValue } from '@slopslap/backend';
import { connectAi, readAiSettings } from '../inference/connect-ai.js';
import type { InferenceClient } from '../inference/inference-client.js';
import { auditJudges } from './audit.js';
import { type Collected, collectCases } from './collect.js';
import { compareRuns } from './compare.js';
import {
  checksumOf,
  describeProvisional,
  evaluationCase,
  EvaluationError,
  labels,
  PARTITIONS,
  type Partition,
  parseJson,
  readDataset,
  readDrafts,
  readLines,
  readLinesIfAny,
  readText,
  requireHostedUse,
} from './dataset.js';
import { decideReports, type Prompt } from './decide.js';
import { findReports } from './find-references.js';
import { judgeReports } from './judge.js';
import { labelCases } from './label.js';
import { runDataset } from './run-dataset.js';
import { criteria, RunStore } from './run-record.js';
import { scoreRun } from './score.js';
import { readSources } from './sources.js';
import { showAudits, showComparison, showJudgment, showPairs, showReport } from './show.js';

const USAGE = `Usage:
  evaluate collect <dataset>
      Rebuild the files of real pull requests from GitHub, and compare them with the recorded checksums.
  evaluate label <dataset>
      Check the suggested defects yourself. Only what you confirm becomes a label.
  evaluate validate <dataset> --partition <name>
      Check a dataset without asking a model.
  evaluate run <dataset> --partition <name> --experiment <id> --model <name> [--criteria <file>]
      [--candidates <run> [--check-model <name>]]
      Review every case. With --candidates, verify the claims of that run. With --check-model, let this model check
      critical and high defects again. This costs money.
  evaluate judge <dataset> <run> [--model <name>]
      Ask a model which reports describe which known defects. This costs money. Without --model, only list the pairs.
  evaluate decide <dataset> <run>
      Decide about each report yourself. Scores only use these decisions.
  evaluate audit <dataset> <run>...
      Compare the judges with your decisions.
  evaluate score <dataset> <run>
      Compute the results of a run from its saved decisions.
  evaluate compare <dataset> <baseline run> <candidate run>
      Compare two saved runs.

The model is asked through OpenRouter, or through the installed tool in REVIEW_AI.

--partition is smoke, development, or final. --runs <directory> says where the runs are. The default is "runs" in the
current directory. --clones <directory> says where collect keeps the repositories. The default is "clones". --json
prints everything as JSON.

Exit status: 0 if the work is complete, 1 if the input is not valid, 2 if cases, answers, or decisions are missing.`;

const INCOMPLETE = 2;

interface Surroundings {
  print?: (text: string) => void;
  /** Answers instead of a real model. */
  client?: Pick<InferenceClient, 'ask'>;
  /** Asks the person at the terminal. */
  prompt?: Prompt;
}

/** Run a command, and return the exit status. */
export async function main(
  args: string[],
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
  { print = console.log, client, prompt }: Surroundings = {},
): Promise<number> {
  const { positionals, values } = readArguments(args);
  const [command, ...names] = positionals;
  const need = (count: number) => {
    if (names.length !== count) throw new EvaluationError(USAGE);
  };
  const directory = resolve(names[0] ?? '.');
  const store = new RunStore(resolve(values.runs));
  const show = (value: unknown, text: string) => print(values.json ? JSON.stringify(value, null, 2) : text);

  const connect = () => client ?? connectAi(readAiSettings(env));

  /** Read the reports before their verification, so that one decision serves every run with the same candidates. */
  const readReports = async (runId: string) => {
    const { run } = store.read(runId);
    const saved = run.candidatesFrom ? store.read(run.candidatesFrom) : store.read(runId);
    const dataset = readDataset(directory, run.dataset.partition);
    return { run: saved.run, dataset, reports: await findReports(dataset, saved, signal) };
  };

  const score = (runId: string) => {
    const saved = store.read(runId);
    const { run } = saved;
    const candidateRun = run.candidatesFrom ? store.read(run.candidatesFrom) : null;
    const report = scoreRun(
      readDataset(directory, run.dataset.partition),
      saved,
      candidateRun,
      store.readDecisions(run),
    );
    return { run, report };
  };

  switch (command) {
    case 'collect': {
      need(1);
      const cases = readLinesIfAny(join(directory, 'cases.jsonl'), evaluationCase);
      const report = ({ caseId, status, checksum, problem, seconds }: Collected) =>
        values.json || print(`${caseId}: ${[status, checksum, problem].filter(Boolean).join(', ')} (${seconds} s)`);
      const sources = readSources(directory);
      const collected = await collectCases(directory, resolve(values.clones), sources, cases, report, signal);
      const complete = collected.filter(({ status }) => status === 'complete').length;
      const excluded = sources.filter(({ disposition }) => disposition !== 'accepted');
      show(
        { collected, excluded },
        [
          `${complete} of ${collected.length} cases are complete.`,
          ...excluded.map(({ caseId, disposition, reason }) => `${caseId} is ${disposition}: ${reason}`),
        ].join('\n'),
      );
      return complete === collected.length ? 0 : INCOMPLETE;
    }
    case 'label': {
      need(1);
      if (!prompt) throw new EvaluationError('This command needs a terminal.');
      const cases = readLines(join(directory, 'cases.jsonl'), evaluationCase);
      const labelled = readLinesIfAny(join(directory, 'labels.jsonl'), labels).map(({ caseId }) => caseId);
      const checksums = new Map(cases.map(({ caseId, checksum }) => [caseId, checksum]));
      for (const [caseId, checksum] of checksums) {
        if (checksumOf(join(directory, 'workspaces', caseId)) === checksum) continue;
        throw new EvaluationError(`The files of ${caseId} do not have the recorded checksum. Run collect again.`);
      }
      const progress = await labelCases(
        ...([directory, readDrafts(directory), checksums, new Set(labelled)] as const),
        ...([print, prompt] as const),
      );
      print(`\n${progress.labelled} of ${progress.cases} cases have labels. ${progress.open} suggestions are open.`);
      return progress.labelled === progress.cases ? 0 : INCOMPLETE;
    }
    case 'validate': {
      need(1);
      const {
        version,
        checksum,
        cases,
        labels: known,
        provisional,
      } = readDataset(directory, readPartition(values.partition));
      const defects = [...known.values()].flatMap((one) => one.defects);
      const critical = defects.filter(({ severity }) => severity === 'critical').length;
      const summary = { version, checksum, cases: cases.length, defects: defects.length, critical, provisional };
      show(
        summary,
        [
          `Version ${version} is valid: ${cases.length} cases with ${defects.length} defects, ${critical} of them critical.`,
          ...(provisional.length > 0 ? [describeProvisional(provisional)] : []),
        ].join('\n'),
      );
      return 0;
    }
    case 'run': {
      need(1);
      const partition = readPartition(values.partition);
      const request = {
        dataset: readDataset(directory, partition),
        partition,
        experimentId: requireOption('experiment', values.experiment),
        model: requireOption('model', values.model),
        criteria: values.criteria ? parseJson(criteria, readText(resolve(values.criteria)), values.criteria) : null,
        candidatesFrom: values.candidates,
        checkModel: values['check-model'],
        client: connect(),
        onCase: ({ caseId, status, failure }: { caseId: string; status: string; failure: string | null }) =>
          values.json || print(`${caseId}: ${failure ?? status}`),
      };
      const run = await runDataset(store, request, signal);
      show(run, `Run ${run.runId} is ${run.status}. Next: evaluate decide.`);
      return run.status === 'complete' ? 0 : INCOMPLETE;
    }
    case 'judge': {
      need(2);
      const { run, dataset, reports } = await readReports(names[1]!);
      if (!values.model) {
        const pairs = reports.flatMap(({ finding, plausible }) =>
          plausible.map(({ defect, reasons }) => ({
            findingId: finding.findingId,
            defectId: defect.defectId,
            reasons,
          })),
        );
        show(pairs, showPairs(pairs, reports.length));
        return 0;
      }
      requireHostedUse(dataset);
      const { labelsChecksum } = dataset;
      const request = { run, reports, labelsChecksum, model: values.model, client: connect() };
      const judgment = await judgeReports(store, request, signal);
      show(judgment, showJudgment(judgment));
      return judgment.status === 'complete' ? 0 : INCOMPLETE;
    }
    case 'decide': {
      need(2);
      if (!prompt) throw new EvaluationError('This command needs a terminal.');
      const { run, reports } = await readReports(names[1]!);
      const decided = new Set(
        store.readDecisions(run).flatMap(({ findingId, decidedBy }) => (decidedBy === 'model' ? [] : [findingId])),
      );
      const open = reports.filter(({ finding }) => !decided.has(finding.findingId));
      const left = await decideReports(store, run.runId, open, print, prompt);
      print(
        `\n${reports.length - left} of ${reports.length} reports have a decision in ${store.decisionsPath(run.runId)}.`,
      );
      return left === 0 ? 0 : INCOMPLETE;
    }
    case 'audit': {
      if (names.length < 2) throw new EvaluationError(USAGE);
      const runIds = names.slice(1).map((runId) => store.read(runId).run.candidatesFrom ?? runId);
      const judged = [...new Set(runIds)].map((runId) => {
        const { run } = store.read(runId);
        const { checksum, labelsChecksum } = readDataset(directory, run.dataset.partition);
        if (run.dataset.checksum !== checksum) throw new EvaluationError(`${runId} used other cases.`);
        // An answer about an older description of a defect says nothing about the current one.
        const judgments = store.readJudgments(runId).filter((one) => one.labelsChecksum === labelsChecksum);
        return { judgments, decisions: store.readDecisions(run) };
      });
      const audits = auditJudges(judged);
      show(audits, showAudits(audits));
      return audits.some(({ pairs }) => pairs > 0) ? 0 : INCOMPLETE;
    }
    case 'score': {
      need(2);
      const { run, report } = score(names[1]!);
      show({ run, report }, showReport(run, report));
      return report.problems.length === 0 ? 0 : INCOMPLETE;
    }
    case 'compare': {
      need(3);
      const [baseline, candidate] = [score(names[1]!), score(names[2]!)];
      const comparison = compareRuns(baseline, candidate);
      show({ baseline, candidate, comparison }, showComparison(baseline.run, candidate.run, comparison));
      return comparison.obstacles.length === 0 ? 0 : INCOMPLETE;
    }
    default:
      throw new EvaluationError(USAGE);
  }
}

function readArguments(args: string[]) {
  const option = { type: 'string' } as const;
  try {
    return parseArgs({
      args,
      allowPositionals: true,
      options: {
        ...{ partition: option, experiment: option, model: option, criteria: option, candidates: option, 'check-model': option },
        ...{ runs: { type: 'string', default: 'runs' }, clones: { type: 'string', default: 'clones' } },
        ...{ json: { type: 'boolean', default: false } },
      },
    });
  } catch (error) {
    throw new EvaluationError(`${(error as Error).message}\n\n${USAGE}`);
  }
}

function readPartition(value: string | undefined): Partition {
  const found = PARTITIONS.find((name) => name === value);
  if (!found) throw new EvaluationError(`--partition must be one of: ${PARTITIONS.join(', ')}.`);
  return found;
}

function requireOption(name: string, value: string | undefined): string {
  if (!value) throw new EvaluationError(`--${name} is required.`);
  return value;
}

/** What to tell the operator about an error. Others are defects of Slopslap and keep their stack. */
export function describeProblem(error: unknown): string | undefined {
  return error instanceof EvaluationError || error instanceof ConfigError ? error.message : undefined;
}
