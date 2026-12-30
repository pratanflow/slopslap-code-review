import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  CutOffAnswerError,
  InferenceClient,
  InferenceError,
  NoPrivateRouteError,
  TransientInferenceError,
  UnusableAnswerError,
} from '../src/inference/inference-client.js';

// The SDK reads this once, when the first client is created, so it applies to the whole file.
process.env.OPENROUTER_DEBUG = 'true';

const CODE = 'const marker = "PRIVATE-CODE";';
const MODEL = 'lab/model';
const question = {
  model: MODEL,
  instructions: 'Find defects.',
  content: CODE,
  answer: z.object({ defects: z.array(z.string()) }),
  maxTokens: 1000,
};
const endpoint = (tag: string, safety_retention?: boolean, model_id = MODEL) => ({ model_id, tag, safety_retention });
const completion = {
  id: 'gen-1',
  object: 'chat.completion',
  created: 1,
  model: 'lab/model-2026',
  system_fingerprint: null,
  choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: '{"defects":["a"]}' } }],
  usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120, cost: 0.0025 },
  openrouter_metadata: {
    attempt: 1,
    endpoints: { total: 1, available: [{ model: MODEL, provider: 'Private Cloud', selected: true }] },
    is_byok: false,
    region: null,
    requested: MODEL,
    strategy: 'direct',
    summary: '',
  },
};

let endpoints: object[];
let answer: () => Response | Promise<Response>;
/** Every request for an answer. The endpoint list is requested without a body. */
let sent: Record<string, any>[];
let listStatus: number;
let listRequests: number;
/** Keeps requests in memory as a real connection would. Otherwise garbage collection can lose their abort signal. */
let open: (Request | string)[];

beforeEach(() => {
  endpoints = [endpoint('private-cloud', false)];
  answer = () => Response.json(completion);
  sent = [];
  listStatus = 200;
  listRequests = 0;
  open = [];
  vi.stubGlobal('fetch', async (input: Request | string, init?: RequestInit) => {
    const request = new Request(input, init);
    open.push(input, request);
    if (request.url.endsWith('/endpoints/zdr')) {
      listRequests++;
      return Response.json({ data: endpoints }, { status: listStatus });
    }
    sent.push((await request.json()) as Record<string, any>);
    request.signal.throwIfAborted();
    return Promise.race([
      answer(),
      new Promise<never>((_, reject) => request.signal.addEventListener('abort', () => reject(request.signal.reason))),
    ]);
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const ask = (signal = new AbortController().signal) => new InferenceClient('test-key').ask(question, signal);
const failure = () => ask().then(() => expect.unreachable(), (error: Error) => error);

describe('ask', () => {
  it('returns the answer and what it used', async () => {
    expect(await ask()).toEqual({
      answer: { defects: ['a'] },
      usage: {
        generationId: 'gen-1',
        requestedModel: MODEL,
        model: 'lab/model-2026',
        provider: 'Private Cloud',
        inputTokens: 100,
        cachedInputTokens: null,
        outputTokens: 20,
        cost: 0.0025,
        durationMs: expect.any(Number),
      },
    });
  });

  it('marks shared text for Anthropic models, and names it so that the same provider answers', async () => {
    const model = 'anthropic/some-model';
    endpoints = [endpoint('private-cloud', false, model)];
    answer = () => Response.json({ ...completion, usage: { ...completion.usage, prompt_tokens_details: { cached_tokens: 80 } } });
    const client = new InferenceClient('test-key');
    const { signal } = new AbortController();
    const about = (content: string, shared?: string) => client.ask({ ...question, model, content, shared }, signal);
    const { usage } = await about(`${CODE} first`, CODE);
    await about(CODE, CODE);
    await about('other', 'other');

    expect(usage).toMatchObject({ inputTokens: 100, cachedInputTokens: 80 });
    const marked = { type: 'text', text: CODE, cache_control: { type: 'ephemeral' } };
    expect(sent[0]!.messages[1].content).toEqual([marked, { type: 'text', text: ' first' }]);
    expect(sent[1]!.messages[1].content).toEqual([marked]);
    expect(sent[0]!.session_id).toMatch(/^[0-9a-f]{64}$/);
    expect(sent[1]!.session_id).toBe(sent[0]!.session_id);
    expect(sent[2]!.session_id).not.toBe(sent[0]!.session_id);
    await expect(about(CODE, 'something else')).rejects.toThrow('must start with');
  });

  it('sends plain text to other models, and no session without shared text', async () => {
    await new InferenceClient('test-key').ask({ ...question, shared: CODE }, new AbortController().signal);
    await ask();

    expect(sent.map(({ messages }) => messages[1].content)).toEqual([CODE, CODE]);
    expect(sent[0]).toHaveProperty('session_id');
    expect(sent[1]).not.toHaveProperty('session_id');
  });

  it('FR-EVAL-001: does not report missing usage as zero', async () => {
    answer = () => Response.json({ ...completion, usage: undefined, openrouter_metadata: undefined });

    expect((await ask()).usage).toMatchObject({ provider: null, inputTokens: null, outputTokens: null, cost: null });
  });

  it.each(['not JSON', '{"defects":"none"}', null])('rejects the answer %j but keeps its usage', async (content) => {
    const choice = { ...completion.choices[0], message: { role: 'assistant', content } };
    answer = () => Response.json({ ...completion, choices: [choice] });

    const error = await failure();
    expect(error).toBeInstanceOf(UnusableAnswerError);
    expect((error as UnusableAnswerError).usage.cost).toBe(0.0025);
  });
});

describe('answers that reach the token limit', () => {
  const cutOff = (content: string | null, finish_reason = 'length') =>
    Response.json({
      ...completion,
      choices: [{ index: 0, finish_reason, message: { role: 'assistant', content } }],
    });

  it.each(['{"defects":["a","b', '', null])('tells the cut-off answer %j apart from one in the wrong form', async (content) => {
    answer = () => cutOff(content);
    const error = await failure();
    expect(error).toBeInstanceOf(CutOffAnswerError);
    expect((error as CutOffAnswerError).usage.cost).toBe(0.0025);

    answer = () => cutOff(content, 'stop');
    expect(await failure()).not.toBeInstanceOf(CutOffAnswerError);
  });

  it('keeps an answer that was complete at the limit', async () => {
    answer = () => cutOff('{"defects":["a"]}');

    expect((await ask()).answer).toEqual({ defects: ['a'] });
  });
});

describe('NFR-SEC-006: send code only to providers that do not keep it', () => {
  it('requires the privacy rules in every request', async () => {
    const client = new InferenceClient('test-key');
    const { signal } = new AbortController();
    await client.ask(question, signal);
    await client.ask(question, signal);

    expect(sent).toHaveLength(2);
    for (const request of sent) {
      expect(request.provider).toEqual({
        zdr: true,
        data_collection: 'deny',
        only: ['private-cloud'],
        require_parameters: true,
      });
      expect(request.plugins).toEqual([{ id: 'web', enabled: false }]);
    }
    expect(listRequests).toBe(1);
  });

  it('limits the thinking only if every allowed endpoint knows this parameter', async () => {
    // Otherwise "require_parameters" would leave no endpoint.
    const askShortly = () => new InferenceClient('test-key').ask({ ...question, effort: 'low' }, new AbortController().signal);
    await askShortly();
    endpoints = [{ ...endpoint('private-cloud', false), supported_parameters: ['reasoning_effort'] }, endpoint('keeps', true)];
    await askShortly();
    await ask();
    expect(sent.map(({ reasoning }) => reasoning)).toEqual([undefined, { effort: 'low' }, undefined]);
  });

  it('allows only endpoints without safety retention', async () => {
    endpoints = [
      endpoint('strict', false),
      endpoint('keeps-for-safety', true),
      endpoint('says-nothing'),
      // Allowing "mixed" would also allow "mixed/global".
      endpoint('mixed', false),
      endpoint('mixed/global', true),
      endpoint('mixed-other', false),
      endpoint('other-model', false, 'lab/other'),
    ];
    await ask();

    expect(sent[0]!.provider.only).toEqual(['strict', 'mixed-other']);
  });

  it.each([
    ['keeps requests for safety', [endpoint('keeps-for-safety', true)]],
    ['is not on the list', []],
  ])('sends nothing when every provider %s', async (_, list) => {
    endpoints = list;

    expect(await failure()).toBeInstanceOf(NoPrivateRouteError);
    expect(sent).toEqual([]);
  });

  it('sends nothing when the list is unavailable', async () => {
    listStatus = 500;

    expect(await failure()).toBeInstanceOf(TransientInferenceError);
    expect(sent).toEqual([]);
  });

  it('does not try again with weaker rules when OpenRouter finds no provider', async () => {
    answer = () => Response.json({ error: { code: 404, message: 'No endpoints found' } }, { status: 404 });

    expect(await failure()).toBeInstanceOf(NoPrivateRouteError);
    expect(sent).toHaveLength(1);
  });

  it('does not print the key or the code, even in debug mode', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await ask();

    expect(log).not.toHaveBeenCalled();
  });
});

describe('NFR-REL-006: tell failures apart and leave retries to the review', () => {
  it.each([
    [408, true],
    [429, true],
    [500, true],
    [502, true],
    [503, true],
    [529, true],
    [400, false],
    [401, false],
    [402, false],
    [403, false],
  ])('HTTP %i may pass by itself: %s', async (code, isTransient) => {
    answer = () => Response.json({ error: { code, message: `Cannot process ${CODE}` } }, { status: code });

    const error = await failure();
    expect(error).toBeInstanceOf(InferenceError);
    expect(error instanceof TransientInferenceError).toBe(isTransient);
    expect(`${error.stack}${JSON.stringify(error)}${error.cause}`).not.toContain('PRIVATE-CODE');
    expect(sent).toHaveLength(1);
  });

  it.each([
    ['30', 30_000],
    ['Thu, 01 Jan 2099 00:00:00 GMT', 0],
    ['Thu, 01 Jan 1970 00:00:00 GMT', 0],
    ['soon', 0],
  ])('reads how long to wait from "%s"', async (value, expected) => {
    answer = () =>
      Response.json({ error: { code: 429, message: '' } }, { status: 429, headers: { 'retry-after': value } });

    expect(await failure()).toMatchObject({ retryAfterMs: expected });
  });

  it('reads a waiting time that is given as a date', async () => {
    const date = new Date(Date.now() + 60_000).toUTCString();
    answer = () =>
      Response.json({ error: { code: 503, message: '' } }, { status: 503, headers: { 'retry-after': date } });

    expect((await failure() as TransientInferenceError).retryAfterMs).toBeGreaterThan(50_000);
  });

  it('recognizes a failure that arrives with HTTP 200', async () => {
    answer = () => Response.json({ id: 'gen-1', error: { code: 429, message: 'Rate limit exceeded' } });

    expect(await failure()).toBeInstanceOf(TransientInferenceError);
  });

  it('treats a lost connection as transient', async () => {
    answer = () => Promise.reject(new TypeError('fetch failed'));

    expect(await failure()).toBeInstanceOf(TransientInferenceError);
    expect(sent).toHaveLength(1);
  });

  it('stops when the review is cancelled', async () => {
    const abort = new AbortController();
    answer = () => new Promise(() => {});
    const asked = ask(abort.signal);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    abort.abort();

    await expect(asked).rejects.toBe(abort.signal.reason);
  });
});
