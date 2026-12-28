import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { ConfigError, requireValue } from '@slopslap/backend';
import { InferenceClient } from '../inference/inference-client.js';
import { compareRuns } from './compare.js';
import { EvaluationError, PARTITIONS, type Partition, parseJson, readDataset, readText } from './dataset.js';
import { runDataset } from './run-dataset.js';
import { criteria, RunStore } from './run-record.js';
import { scoreRun } from './score.js';
import { showComparison, showReport } from './show.js';

const USAGE = `Usage:
  evaluate validate <dataset> --partition <name>
      Check a dataset without asking a model.
  evaluate run <dataset> --partition <name> --experiment <id> --model <name> [--criteria <file>] [--candidates <run>]
      Review every case. With --candidates, verify the claims of that run. This costs money.
  evaluate score <dataset> <run>
      Compute the results of a run from its saved decisions.
  evaluate compare <dataset> <baseline run> <candidate run>
      Compare two saved runs.

--partition is smoke, development, or final. --runs <directory> says where the runs are. The default is "runs" in the
current directory. --json prints everything as JSON.

Exit status: 0 if the work is complete, 1 if the input is not valid, 2 if a run or its decisions are incomplete.`;

const INCOMPLETE = 2;

interface Surroundings {
  print?: (text: string) => void;
  /** Answers instead of OpenRouter. */
  client?: Pick<InferenceClient, 'ask'>;
}

/** Run a command, and return the exit status. */
export async function main(
  args: string[],
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
  { print = console.log, client }: Surroundings = {},
): Promise<number> {
  const { positionals, values } = readArguments(args);
  const [command, ...names] = positionals;
  const need = (count: number) => {
    if (names.length !== count) throw new EvaluationError(USAGE);
  };
  const directory = resolve(names[0] ?? '.');
  const store = new RunStore(resolve(values.runs));
  const show = (value: unknown, text: string) => print(values.json ? JSON.stringify(value, null, 2) : text);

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
    case 'validate': {
      need(1);
      const { version, checksum, cases, labels } = readDataset(directory, readPartition(values.partition));
      const defects = [...labels.values()].flatMap((one) => one.defects);
      const critical = defects.filter(({ severity }) => severity === 'critical').length;
      const summary = { version, checksum, cases: cases.length, defects: defects.length, critical };
      show(
        summary,
        `Version ${version} is valid: ${cases.length} cases with ${defects.length} defects, ${critical} of them critical.`,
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
        client: client ?? new InferenceClient(requireValue('OPENROUTER_API_KEY', env.OPENROUTER_API_KEY)),
        onCase: ({ caseId, status, failure }: { caseId: string; status: string; failure: string | null }) =>
          values.json || print(`${caseId}: ${failure ?? status}`),
      };
      const run = await runDataset(store, request, signal);
      show(
        run,
        `Run ${run.runId} is ${run.status}. Decisions belong in ${store.decisionsPath(run.candidatesFrom ?? run.runId)}.`,
      );
      return run.status === 'complete' ? 0 : INCOMPLETE;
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
        ...{ partition: option, experiment: option, model: option, criteria: option, candidates: option },
        ...{ runs: { type: 'string', default: 'runs' }, json: { type: 'boolean', default: false } },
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
