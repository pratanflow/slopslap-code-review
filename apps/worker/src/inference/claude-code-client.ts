import { z } from 'zod';
import {
  CutOffAnswerError,
  type InferenceClient,
  InferenceError,
  type Question,
  TransientInferenceError,
  UnusableAnswerError,
  type Usage,
} from './inference-client.js';
import { readEvents, runTool } from './run-tool.js';

export const CLAUDE_CODE = {
  name: 'Claude Code',
  command: 'claude',
  variables: ['CLAUDE_CONFIG_DIR', 'ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN'],
};

/** One answer, and a few corrections if it had the wrong form. A model that keeps asking for tools must stop. */
const MAX_TURNS = 4;
/** Errors for which the same request would fail again. */
const PERMANENT_ERRORS = new Set([
  ...['authentication_failed', 'oauth_org_not_allowed', 'billing_error'],
  ...['invalid_request', 'model_not_found'],
]);

const count = z.number().optional().default(0);
// The events of `claude --output-format stream-json`. Unknown events and fields are ignored.
const event = z.discriminatedUnion('type', [
  z.object({ type: z.literal('system'), claude_code_version: z.string().optional() }),
  z.object({
    type: z.literal('assistant'),
    error: z.string().optional(),
    message: z.object({ model: z.string() }),
  }),
  z.object({
    type: z.literal('rate_limit_event'),
    rate_limit_info: z.object({ status: z.string(), resetsAt: z.number().optional() }),
  }),
  z.object({
    type: z.literal('result'),
    session_id: z.string(),
    is_error: z.boolean(),
    subtype: z.string(),
    structured_output: z.unknown().optional(),
    usage: z.object({
      input_tokens: count,
      cache_creation_input_tokens: count,
      cache_read_input_tokens: count,
      output_tokens: count,
    }),
  }),
]);
type Event = z.infer<typeof event>;

/** Asks a model through the Claude Code that is installed on this machine, with the account of its user (ADR 0021). */
export class ClaudeCodeClient implements Pick<InferenceClient, 'ask'> {
  async ask<T>(question: Question<T>, signal: AbortSignal): Promise<{ answer: T; usage: Usage }> {
    const { model, instructions, content, answer, maxTokens, effort } = question;
    // Claude Code does not know the version of JSON Schema that Zod names, but accepts the schema without it.
    const { $schema: _, ...schema } = z.toJSONSchema(answer);
    const start = performance.now();
    const { output } = await runTool(
      {
        ...CLAUDE_CODE,
        args: [
          ...['--print', '--output-format', 'stream-json', '--verbose', '--no-session-persistence'],
          ...['--model', model, '--system-prompt', instructions, '--json-schema', JSON.stringify(schema)],
          // The code under review is untrusted, so the model gets no tools. Hooks, MCP servers, skills, and CLAUDE.md
          // of the user stay out too.
          ...['--tools', '', '--safe-mode', '--strict-mcp-config', '--disable-slash-commands'],
          ...['--max-turns', String(MAX_TURNS)],
        ],
        input: content,
        env: {
          CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(maxTokens),
          CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
          // The review decides about retries.
          CLAUDE_CODE_MAX_RETRIES: '0',
          ...(effort && { CLAUDE_CODE_EFFORT_LEVEL: effort }),
        },
      },
      signal,
    );
    const events = readEvents(output).flatMap((line) => event.safeParse(line).data ?? []);
    const result = events.find((one) => one.type === 'result');
    if (!result) throw new InferenceError('Claude Code ended without a result.');

    const usage = readUsage(model, events, result, performance.now() - start);
    const error = events.findLast((one) => one.type === 'assistant')?.error;
    if (error === 'max_output_tokens') throw new CutOffAnswerError(usage);
    // Other subtypes mean that the model did not reach an answer, such as "error_max_turns".
    if (result.is_error && result.subtype === 'success') throw describeFailure(error, events);
    const parsed = answer.safeParse(result.structured_output);
    if (result.is_error || !parsed.success) throw new UnusableAnswerError(usage);
    return { answer: parsed.data, usage };
  }
}

function describeFailure(error: string | undefined, events: Event[]): InferenceError {
  const message = `Claude Code reported the error ${error ?? 'unknown'}.`;
  if (error && PERMANENT_ERRORS.has(error)) return new InferenceError(message);
  // The plan of the user has a limit, and Claude Code says when it ends.
  const limit = events.find((one) => one.type === 'rate_limit_event' && one.rate_limit_info.status === 'rejected');
  const resetsAt = limit?.type === 'rate_limit_event' ? limit.rate_limit_info.resetsAt : undefined;
  return new TransientInferenceError(message, resetsAt ? readDelay(resetsAt) : 0);
}

function readDelay(resetsAt: number): number {
  // The longest limit of a plan is for a week, so anything later is a mistake.
  const delay = resetsAt * 1000 - Date.now();
  return Math.min(Math.max(delay, 0), 7 * 24 * 60 * 60 * 1000);
}

function readUsage(
  requestedModel: string,
  events: Event[],
  { session_id, usage }: Extract<Event, { type: 'result' }>,
  durationMs: number,
): Usage {
  const version = events.find((one) => one.type === 'system' && one.claude_code_version);
  // Claude Code reports its own errors as answers of the model "<synthetic>".
  const answered = events.findLast((one) => one.type === 'assistant' && !one.message.model.startsWith('<'));
  return {
    generationId: session_id,
    requestedModel,
    model: answered?.type === 'assistant' ? answered.message.model : requestedModel,
    provider: ['Claude Code', version?.type === 'system' && version.claude_code_version].filter(Boolean).join(' '),
    inputTokens: usage.input_tokens + usage.cache_creation_input_tokens + usage.cache_read_input_tokens,
    cachedInputTokens: usage.cache_read_input_tokens,
    outputTokens: usage.output_tokens,
    // Claude Code only estimates it, and a subscription charges nothing for a request.
    cost: null,
    durationMs: Math.round(durationMs),
  };
}
