import { createHash } from 'node:crypto';
import { OpenRouter } from '@openrouter/sdk';
import type { ChatResult } from '@openrouter/sdk/models';
import { ConnectionError, OpenRouterError, RequestTimeoutError } from '@openrouter/sdk/models/errors';
import type { CategorizedError, FailureCategory } from '@slopslap/backend';
import { z } from 'zod';
import { PrivateEndpoints } from './private-endpoints.js';

const TIMEOUT_MS = 6 * 60 * 1000;
/** Ignore longer waiting times, which can only be a mistake. */
const MAX_RETRY_AFTER_MS = 24 * 60 * 60 * 1000;

// These messages never include what the provider answered, because it can repeat repository content.

/** The request failed, and sending it again would fail the same way. */
export class InferenceError extends Error implements CategorizedError {
  readonly category: FailureCategory = 'rejected';
}

/** A failure that may pass by itself, such as a rate limit. */
export class TransientInferenceError extends InferenceError {
  override readonly category = 'inferenceUnavailable';

  constructor(
    message: string,
    /** How long the provider asks to wait. Zero if it does not say. */
    readonly retryAfterMs = 0,
  ) {
    super(message);
  }
}

/** No provider meets the privacy rules, so the code was not processed. */
export class NoPrivateRouteError extends InferenceError {
  override readonly category = 'unroutable';
}

/** The model answered in the wrong form. The answer still cost something. */
export class UnusableAnswerError extends InferenceError {
  override readonly category = 'unusable';

  constructor(readonly usage: Usage) {
    super('The model did not answer in the requested form.');
  }
}

/** The model reached the token limit before it finished. A question about less code can still succeed. */
export class CutOffAnswerError extends UnusableAnswerError {}

/** What one request used. Null means that nobody reported it, which is not the same as zero. */
export interface Usage {
  /** The ID that OpenRouter or the installed tool gave the request. Tells two similar requests apart. */
  generationId: string;
  requestedModel: string;
  model: string;
  /** Who answered: a provider of OpenRouter, or the installed tool and its version. */
  provider: string | null;
  inputTokens: number | null;
  /** The part of the input tokens that the provider had kept from an earlier request, and that cost less. */
  cachedInputTokens: number | null;
  outputTokens: number | null;
  /** In US dollars, as charged. */
  cost: number | null;
  durationMs: number;
}

export interface Question<T> {
  model: string;
  instructions: string;
  /** Untrusted, such as code. Kept apart from the instructions. */
  content: string;
  /** The start of the content, if other questions of the review start with the same text. A provider then charges less for it. */
  shared?: string;
  /** The form of the answer. */
  answer: z.ZodType<T>;
  maxTokens: number;
  /** Think only a little before the answer, if the model lets us choose. Often, thinking uses most of the tokens. */
  effort?: 'low';
}

/** Asks a model through OpenRouter, with its privacy rules (ADR 0002). */
export class InferenceClient {
  private readonly endpoints = new PrivateEndpoints();
  private readonly openRouter: OpenRouter;

  constructor(apiKey: string) {
    this.openRouter = new OpenRouter({
      apiKey,
      timeoutMs: TIMEOUT_MS,
      // By default, the SDK repeats failed requests for up to an hour. The review decides about retries.
      retryConfig: { strategy: 'none' },
      // Otherwise the variable OPENROUTER_DEBUG would print the key and the code.
      debugLogger: { group() {}, groupEnd() {}, log() {} },
    });
  }

  async ask<T>(question: Question<T>, signal: AbortSignal): Promise<{ answer: T; usage: Usage }> {
    const { content, shared = '' } = question;
    if (!content.startsWith(shared)) throw new Error('The content must start with the shared text.');
    const start = performance.now();
    let result: ChatResult;
    try {
      result = await this.send(question, signal);
    } catch (error) {
      signal.throwIfAborted();
      throw describeFailure(error);
    }
    const usage = readUsage(question.model, result, performance.now() - start);
    const choice = result.choices[0];
    const answer = question.answer.safeParse(parseJson(choice?.message.content));
    if (!answer.success) {
      throw choice?.finishReason === 'length' ? new CutOffAnswerError(usage) : new UnusableAnswerError(usage);
    }
    return { answer: answer.data, usage };
  }

  private async send(question: Question<unknown>, signal: AbortSignal): Promise<ChatResult> {
    const { model, instructions, content, shared, answer, maxTokens, effort } = question;
    const only = await this.findEndpoints(model, signal);
    if (only.length === 0) throw new NoPrivateRouteError('No provider of the model meets the privacy rules.');
    return this.openRouter.chat.send(
      {
        // Also report which provider answered.
        xOpenRouterMetadata: 'enabled',
        chatRequest: {
          model,
          messages: [
            { role: 'system', content: instructions },
            { role: 'user', content: shared && needsCacheMark(model) ? markShared(content, shared) : content },
          ],
          // Only the provider that answered an earlier question still has the shared text.
          ...(shared && { sessionId: createHash('sha256').update(instructions).update(shared).digest('hex') }),
          maxTokens,
          // Every parameter is required, so a model that does not know this one would not get the question.
          ...(effort && (await this.endpoints.supports(model, 'reasoning_effort', only, signal)) && { reasoning: { effort } }),
          responseFormat: {
            type: 'json_schema',
            jsonSchema: { name: 'answer', strict: true, schema: z.toJSONSchema(answer) },
          },
          provider: { zdr: true, dataCollection: 'deny', only, requireParameters: true },
          // An account setting can add web search to every request, which would send code to a search engine.
          plugins: [{ id: 'web', enabled: false }],
          stream: false,
        },
      },
      { signal },
    );
  }

  private async findEndpoints(model: string, signal: AbortSignal): Promise<string[]> {
    try {
      return await this.endpoints.find(model, signal);
    } catch {
      throw new TransientInferenceError('The list of private endpoints is unavailable.');
    }
  }
}

/** Anthropic models only keep text that a request marks. For the others, the provider decides. */
const needsCacheMark = (model: string) => model.startsWith('anthropic/');

/** Let the provider keep the shared text for five minutes. Keeping it costs a quarter more once, and reading it a tenth. */
function markShared(content: string, shared: string) {
  const rest = content.slice(shared.length);
  return [
    { type: 'text' as const, text: shared, cacheControl: { type: 'ephemeral' as const } },
    // A provider rejects empty text.
    ...(rest ? [{ type: 'text' as const, text: rest }] : []),
  ];
}

function describeFailure(error: unknown): InferenceError {
  if (error instanceof InferenceError) return error;
  if (error instanceof ConnectionError || error instanceof RequestTimeoutError) {
    return new TransientInferenceError('OpenRouter did not answer.');
  }
  const status = error instanceof OpenRouterError ? readStatus(error) : undefined;
  if (status === 404) return new NoPrivateRouteError('OpenRouter found no provider that meets the privacy rules.');
  const message = `The request to OpenRouter failed with status ${status ?? 'unknown'}.`;
  const isTransient = status !== undefined && (status === 408 || status === 429 || status >= 500);
  if (!isTransient) return new InferenceError(message);
  return new TransientInferenceError(message, readRetryAfter((error as OpenRouterError).headers));
}

/** The header holds either seconds or a date. */
function readRetryAfter(headers: Headers): number {
  const value = headers.get('retry-after') ?? '';
  const delay = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
  return delay > 0 && delay <= MAX_RETRY_AFTER_MS ? delay : 0;
}

/** A failure after the provider started comes with HTTP 200 and has its real status in the body. */
function readStatus({ statusCode, body }: OpenRouterError): number | undefined {
  if (statusCode !== 200) return statusCode;
  const failure = z.object({ error: z.object({ code: z.number() }) }).safeParse(parseJson(body));
  return failure.data?.error.code;
}

function readUsage(requestedModel: string, result: ChatResult, durationMs: number): Usage {
  const { id, model, usage, openrouterMetadata } = result;
  return {
    generationId: id,
    requestedModel,
    model,
    provider: openrouterMetadata?.endpoints.available.find(({ selected }) => selected)?.provider ?? null,
    inputTokens: usage?.promptTokens ?? null,
    cachedInputTokens: usage?.promptTokensDetails?.cachedTokens ?? null,
    outputTokens: usage?.completionTokens ?? null,
    cost: usage?.cost ?? null,
    durationMs: Math.round(durationMs),
  };
}

export function parseJson(text: unknown): unknown {
  try {
    return JSON.parse(String(text));
  } catch {
    return undefined;
  }
}
