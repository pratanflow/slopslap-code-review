import { z } from 'zod';
import {
  type InferenceClient,
  InferenceError,
  parseJson,
  type Question,
  TransientInferenceError,
  UnusableAnswerError,
  type Usage,
} from './inference-client.js';
import { readEvents, readVersion, runTool } from './run-tool.js';

export const CODEX = { name: 'Codex', command: 'codex', variables: ['CODEX_HOME', 'CODEX_API_KEY'] };

/** Codex does not say in a fixed form when the limit of the plan ends. The shorter limit is for five hours. */
const LIMIT_DELAY_MS = 2.5 * 60 * 60 * 1000;
/** Everything that gives the model access to the machine or to other services. */
const DISABLED_FEATURES = [
  ...['shell_tool', 'unified_exec', 'code_mode_host', 'view_image', 'image_generation', 'multi_agent', 'goals'],
  ...['statsig_gates', 'apps', 'plugins', 'tool_suggest', 'browser_use', 'computer_use', 'hooks'],
];
const INSTRUCTIONS = 'instructions.md';
const SCHEMA = 'schema.json';

// The events of `codex exec --json`. Unknown events and fields are ignored.
const event = z.discriminatedUnion('type', [
  z.object({ type: z.literal('thread.started'), thread_id: z.string() }),
  z.object({
    type: z.literal('item.completed'),
    item: z.object({ type: z.literal('agent_message'), text: z.string() }),
  }),
  z.object({
    type: z.literal('turn.completed'),
    usage: z.object({ input_tokens: z.number(), cached_input_tokens: z.number().optional(), output_tokens: z.number() }),
  }),
  z.object({ type: z.literal('turn.failed'), error: z.object({ message: z.string() }) }),
]);

/** Asks a model through the Codex that is installed on this machine, with the account of its user (ADR 0021). */
export class CodexClient implements Pick<InferenceClient, 'ask'> {
  /** Codex has no limit for the length of an answer, so `maxTokens` has no effect. */
  async ask<T>(question: Question<T>, signal: AbortSignal): Promise<{ answer: T; usage: Usage }> {
    const { model, instructions, content, answer, effort } = question;
    const version = await readVersion(CODEX, signal);
    const start = performance.now();
    const { output } = await runTool(
      {
        ...CODEX,
        args: [
          ...['exec', '--json', '--ephemeral', '--skip-git-repo-check', '--color', 'never'],
          ...['--model', model, '--output-schema', `../${SCHEMA}`],
          // The code under review is untrusted, so the model gets no tools. What Codex still offers cannot write
          // because of the sandbox, and nobody is asked to allow it.
          ...DISABLED_FEATURES.flatMap((feature) => ['--disable', feature]),
          ...['--web-search', 'disabled', '--no-subagents', '--sandbox', 'read-only'],
          ...['--ignore-user-config', '--ignore-rules'],
          ...setting('approval_policy', 'never'),
          ...setting('analytics.enabled', false),
          ...setting('model_instructions_file', `../${INSTRUCTIONS}`),
          ...setting('project_doc_max_bytes', 0),
          ...setting('include_environment_context', false),
          ...setting('include_permissions_instructions', false),
          ...setting('skills.include_instructions', false),
          ...(effort ? setting('model_reasoning_effort', effort) : []),
          '-',
        ],
        input: content,
        files: { [INSTRUCTIONS]: instructions, [SCHEMA]: JSON.stringify(z.toJSONSchema(answer)) },
      },
      signal,
    );
    const events = readEvents(output).flatMap((line) => event.safeParse(line).data ?? []);
    const failed = events.find((one) => one.type === 'turn.failed');
    if (failed) throw describeFailure(failed.error.message);
    const thread = events.find((one) => one.type === 'thread.started');
    const completed = events.find((one) => one.type === 'turn.completed');
    if (!thread || !completed) throw new InferenceError('Codex ended without a result.');

    const usage: Usage = {
      generationId: thread.thread_id,
      requestedModel: model,
      // Codex does not report which model answered.
      model,
      provider: ['Codex', version].filter(Boolean).join(' '),
      inputTokens: completed.usage.input_tokens,
      cachedInputTokens: completed.usage.cached_input_tokens ?? null,
      outputTokens: completed.usage.output_tokens,
      cost: null,
      durationMs: Math.round(performance.now() - start),
    };
    const parsed = answer.safeParse(parseJson(events.findLast((one) => one.type === 'item.completed')?.item.text));
    if (!parsed.success) throw new UnusableAnswerError(usage);
    return { answer: parsed.data, usage };
  }
}

/** The value is TOML, which writes these like JSON. */
function setting(key: string, value: string | number | boolean): string[] {
  return ['--config', `${key}=${JSON.stringify(value)}`];
}

/** Codex only describes a failure in words. They can repeat the code, so they stay out of the message. */
function describeFailure(text: string): InferenceError {
  if (/usage limit|quota/i.test(text)) {
    return new TransientInferenceError('The limit of the Codex plan is reached.', LIMIT_DELAY_MS);
  }
  const status = Number(/\bstatus:? (\d{3})\b/.exec(text)?.[1]);
  const isPermanent = status >= 400 && status < 500 && status !== 408 && status !== 429;
  const message = `Codex failed with status ${status || 'unknown'}.`;
  return isPermanent ? new InferenceError(message) : new TransientInferenceError(message);
}
