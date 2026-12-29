import { Logger } from '@nestjs/common';
import { findPackages } from '../context/imports.js';
import type { ReviewInput } from '../context/review-input.js';
import { type InferenceClient, InferenceError } from '../inference/inference-client.js';
import type { DefectCandidate } from '../pipeline/candidate-prompt.js';
import { numberSource, quote } from '../pipeline/describe-bundle.js';
import { readMore } from '../pipeline/more-files.js';
import type { ReviewCheckpoints } from '../reviews/review-checkpoints.js';
import { type Recorded, type Recorder, RecorderError } from './recorder.js';
import { RECORDING_INSTRUCTIONS, type RecordingScript, recordingAnswer } from './recording-prompt.js';

/** The most severe ones. Each costs a question to the model and up to a minute. */
const MAX_RECORDINGS = 3;
/** The first script, and one correction. */
const MAX_TRIES = 2;
/** Includes the tokens that a model uses to think. */
const MAX_ANSWER_TOKENS = 8_000;
/** The model only sees the code of the defect. The recorder gets all files. */
const MAX_CHARACTERS = 40_000;
const MAX_EXTRA_FILES = 50;
const SEVERITIES: DefectCandidate['severity'][] = ['critical', 'high', 'medium', 'low'];
/** What the recorder can run. */
const RUNNABLE = /\.(?:[cm]?[jt]s|[jt]sx)$/;

/** The recorder has it. */
const REACT = /^react(?:-dom)?(?:\/|$)/;

const NOTHING_HAPPENED =
  'Every check found what it expected. Does the script cause the situation of the defect, and does check get what the code really returned? If both are right, send the same script again.';

const logger = new Logger('Recordings');

/**
 * Record the most severe confirmed defects (FR-VERIFY-003). A recording helps people to understand a finding. It
 * never changes a verdict, and a review without one is still complete, so only a cancelled review ends this early.
 */
export async function recordDefects(
  input: ReviewInput,
  model: string,
  client: Pick<InferenceClient, 'ask'>,
  checkpoints: Pick<ReviewCheckpoints, 'meter' | 'findUnrecorded' | 'saveRecording'>,
  recorder: Pick<Recorder, 'record'>,
  signal: AbortSignal,
): Promise<void> {
  const writer = checkpoints.meter(client, 'recording');
  const defects = (await checkpoints.findUnrecorded())
    .filter(({ candidate: { location } }) => RUNNABLE.test(location.path) && input.sources.has(location.path))
    .sort((a, b) => SEVERITIES.indexOf(a.candidate.severity) - SEVERITIES.indexOf(b.candidate.severity))
    .slice(0, MAX_RECORDINGS);
  const results = await Promise.allSettled(
    defects.map(async ({ id, candidate }) => {
      const found = await recordDefect(candidate, input, model, writer, recorder, signal);
      if (found) await checkpoints.saveRecording(id, found.script, found.recorded);
    }),
  );
  signal.throwIfAborted();
  for (const result of results) {
    if (result.status === 'fulfilled') continue;
    const { reason } = result;
    if (!(reason instanceof InferenceError || reason instanceof RecorderError)) throw reason;
    logger.warn(`A defect was not recorded: ${reason.message}`);
  }
}

async function recordDefect(
  candidate: DefectCandidate,
  input: ReviewInput,
  model: string,
  client: Pick<InferenceClient, 'ask'>,
  recorder: Pick<Recorder, 'record'>,
  signal: AbortSignal,
) {
  const { path } = candidate.location;
  const bundle = input.bundles.find(({ files }) => files.some((file) => file.path === path));
  // The related files import these, so the code does not run without them.
  const { sources } = await readMore(input, bundle?.available.slice(0, MAX_EXTRA_FILES) ?? [], signal);
  const question = describeDefect(candidate, sources, bundle?.related ?? [], bundle?.available ?? []);

  let problem = '';
  let unshown: { script: RecordingScript; recorded: Recorded } | null = null;
  for (let tried = 0; tried < MAX_TRIES; tried++) {
    const { answer } = await client.ask(
      {
        model,
        instructions: RECORDING_INSTRUCTIONS,
        content: question + problem,
        answer: recordingAnswer,
        maxTokens: MAX_ANSWER_TOKENS,
      },
      signal,
    );
    const { impossible, ...script } = answer;
    if (impossible !== null || !script.script.trim()) break;
    const result = await recorder.record({ ...script, title: candidate.claim }, sources, signal);
    // A script that does not run this code proves nothing about it.
    const hasRun = 'checks' in result && result.used.includes(path);
    if (hasRun && result.checks.some(({ isMet }) => !isMet)) return { script, recorded: result };
    // Often the script is wrong and not the finding, so look at it once more before people see that nothing happened.
    if (hasRun) unshown = { script, recorded: result };
    const error = 'error' in result ? result.error : hasRun ? NOTHING_HAPPENED : `The script did not run any code of ${path}.`;
    problem = `\n\n${describeProblem(script, error)}`;
  }
  return unshown;
}

function describeDefect(
  candidate: DefectCandidate,
  sources: Map<string, string>,
  related: string[],
  available: string[],
): string {
  const { location, claim, trigger, consequence, evidence } = candidate;
  const files = [...sources.keys()].filter((path) => RUNNABLE.test(path));
  // The model does not see all of this code. Without the names, it would need another question to learn them.
  const packages = new Set([location.path, ...related, ...available].flatMap((path) => findPackages(sources.get(path) ?? '')));
  const sections = [
    `=== Defect ===\n${quote({ location, claim, trigger, consequence })}`,
    `=== Files ===\n${files.map(quote).join('\n')}`,
    `=== Packages in the used code ===\n${[...packages].filter((name) => !REACT.test(name)).map(quote).join('\n')}`,
  ];
  let left = MAX_CHARACTERS;
  // The most important ones come first, in case not everything fits.
  for (const path of new Set([location.path, ...evidence.map((item) => item.path), ...related])) {
    const source = sources.get(path);
    if (source === undefined || !RUNNABLE.test(path)) continue;
    const section = `=== Code of ${quote(path)} ===\n${numberSource(source).lines.join('\n')}`;
    if (section.length > left) continue;
    left -= section.length;
    sections.push(section);
  }
  return sections.join('\n\n');
}

function describeProblem(script: RecordingScript, error: string): string {
  return `=== Your last answer did not work. Correct it, or say why it is impossible ===\n${quote({ ...script, error })}`;
}
