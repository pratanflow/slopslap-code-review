import type { ChangeRecordingFailure } from '@slopslap/backend';
import type { ReviewInput } from '../context/review-input.js';
import type { InferenceClient } from '../inference/inference-client.js';
import { CHANGE_INSTRUCTIONS, changeAnswer } from './change-prompt.js';
import { collectRunnable, completeScript, describeChangeCode, findShowable, identifyChange, type PullRequestText } from './describe-change-code.js';
import { describeProblem } from './record-defects.js';
import type { Recorded, Recorder } from './recorder.js';
import type { RecordingScript } from './recording-prompt.js';

/** The first script, and one correction. */
const MAX_TRIES = 2;
/** Includes the tokens that a model uses to think. */
const MAX_ANSWER_TOKENS = 8_000;
const MAX_NOT_SHOWN = 3;
const MAX_TEXT = 300;

/** A script and what it is about. */
export interface ChangeScript {
  title: string;
  notShown: string[];
  script: RecordingScript;
  /** Identifies the change that it was written for. */
  basis: string;
}
export type ChangeResult =
  | (ChangeScript & { recorded: Recorded; isReused: boolean })
  | { failure: ChangeRecordingFailure; reason?: string };

/**
 * Record what a pull request does (FR-VERIFY-004). The model answers one question, or two if its script does not work.
 * It never sees the picture: the script compares, and a program decides what is as expected.
 */
export async function recordChange(
  text: PullRequestText,
  input: ReviewInput,
  model: string,
  client: Pick<InferenceClient, 'ask'>,
  recorder: Pick<Recorder, 'record'>,
  /** The script of an earlier revision, if everything in it was as expected. */
  previous: ChangeScript | null,
  signal: AbortSignal,
): Promise<ChangeResult> {
  const changes = findShowable(input);
  if (changes.length === 0) return { failure: 'nothing' };
  const paths = changes.map(({ path }) => path);
  const runnable = await collectRunnable(paths, input, signal);
  const basis = identifyChange(text, changes, runnable.files);
  const run = ({ title, script }: Pick<ChangeScript, 'title' | 'script'>) => recorder.record({ ...script, title }, runnable.files, signal);
  // A script that does not run the changed code proves nothing about it.
  const isUseful = (result: Awaited<ReturnType<typeof run>>): result is Recorded =>
    'checks' in result && result.used.some((path) => paths.includes(path));

  if (previous?.basis === basis) {
    const recorded = await run(previous);
    // Otherwise the change may be a different one now, so only a new script can tell what is right.
    if (isUseful(recorded) && recorded.checks.every(({ isMet }) => isMet)) return { ...previous, recorded, isReused: true };
  }

  const question = describeChangeCode(text, changes, runnable);
  let problem = '';
  for (let tried = 0; tried < MAX_TRIES; tried++) {
    const { answer } = await client.ask(
      { model, instructions: CHANGE_INSTRUCTIONS, content: question + problem, answer: changeAnswer, maxTokens: MAX_ANSWER_TOKENS, effort: 'low' },
      signal,
    );
    const { impossible, title, notShown, ...given } = answer;
    if (impossible !== null) return { failure: 'impossible', reason: impossible.slice(0, MAX_TEXT) };
    const script = { ...given, script: completeScript(given.script, paths, runnable.files) };
    const recorded = await run({ title, script });
    // Never ask again because a check failed. The model could make it pass, and hide what is wrong.
    if (isUseful(recorded)) return { title: title.slice(0, MAX_TEXT), notShown: notShown.slice(0, MAX_NOT_SHOWN).map((one) => one.slice(0, MAX_TEXT)), script, basis, recorded, isReused: false };
    problem = `\n\n${describeProblem(given, 'error' in recorded ? recorded.error : 'The script did not run any changed code.')}`;
  }
  return { failure: 'script' };
}
