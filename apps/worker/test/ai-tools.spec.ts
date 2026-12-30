import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ClaudeCodeClient } from '../src/inference/claude-code-client.js';
import { CodexClient } from '../src/inference/codex-client.js';
import { connectAi, readAiSettings } from '../src/inference/connect-ai.js';
import {
  CutOffAnswerError,
  InferenceClient,
  InferenceError,
  TransientInferenceError,
  UnusableAnswerError,
} from '../src/inference/inference-client.js';

const CODE = 'const marker = "PRIVATE-CODE";';
const question = {
  model: 'some-model',
  instructions: 'Find defects.',
  content: CODE,
  answer: z.object({ defects: z.array(z.string()) }),
  maxTokens: 1000,
};

/** What the stand-in for a tool saw. */
interface Call {
  args: string[];
  env: Record<string, string>;
  input: string;
  cwd: string;
  cwdFiles: string[];
  files: Record<string, string>;
}

let directory: string;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'ai-tools-'));
  mkdirSync(join(directory, 'bin'));
  vi.stubEnv('PATH', `${join(directory, 'bin')}${delimiter}${process.env.PATH}`);
});
afterEach(() => vi.unstubAllEnvs());

/** Put a stand-in for the tool on the path. It records how it was started, and then runs the script. */
function install(command: string, script: string): void {
  const text = `#!${process.execPath}
const fs = require('node:fs');
if (process.argv[2] === '--version') { console.log('${command}-cli 9.8.7'); process.exit(); }
const input = fs.readFileSync(0, 'utf8');
const files = Object.fromEntries(
  fs.readdirSync('..', { withFileTypes: true }).filter((one) => one.isFile())
    .map(({ name }) => [name, fs.readFileSync('../' + name, 'utf8')]),
);
const call = { args: process.argv.slice(2), env: process.env, input, cwd: process.cwd(), cwdFiles: fs.readdirSync('.'), files };
fs.writeFileSync(${JSON.stringify(join(directory, 'call.json'))}, JSON.stringify(call));
const print = (...events) => events.forEach((event) => console.log(JSON.stringify(event)));
${script}`;
  writeFileSync(join(directory, 'bin', command), text, { mode: 0o755 });
}
const readCall = () => JSON.parse(readFileSync(join(directory, 'call.json'), 'utf8')) as Call;
const optionOf = ({ args }: Call, name: string) => args[args.indexOf(name) + 1];
const print = (events: object[]) => `print(...${JSON.stringify(events)});`;

const { signal } = new AbortController();
const failureOf = (client: Pick<InferenceClient, 'ask'>) =>
  client.ask(question, signal).then(() => expect.unreachable(), (error: Error) => error);

const usage = {
  input_tokens: 10,
  cache_creation_input_tokens: 20,
  cache_read_input_tokens: 70,
  output_tokens: 5,
};
const init = { type: 'system', subtype: 'init', claude_code_version: '2.1.0' };
const said = (more = {}) => ({ type: 'assistant', message: { model: 'some-model-2026' }, ...more });
const result = (more = {}) => ({
  type: 'result',
  subtype: 'success',
  is_error: false,
  session_id: 'session-1',
  structured_output: { defects: ['a'] },
  total_cost_usd: 0.5,
  usage,
  ...more,
});
const reported = (error: string) => [
  init,
  said({ error, message: { model: '<synthetic>' } }),
  result({ is_error: true, structured_output: undefined }),
];

const started = { type: 'thread.started', thread_id: 'thread-1' };
const message = (text: string) => ({ type: 'item.completed', item: { type: 'agent_message', text } });
const completed = {
  type: 'turn.completed',
  usage: { input_tokens: 100, cached_input_tokens: 70, output_tokens: 5 },
};
const failed = (text: string) => [started, { type: 'turn.failed', error: { message: text } }];

const tools = [
  {
    command: 'claude',
    client: new ClaudeCodeClient(),
    answers: [init, said(), result()],
    expected: { generationId: 'session-1', model: 'some-model-2026', provider: 'Claude Code 2.1.0' },
  },
  {
    command: 'codex',
    client: new CodexClient(),
    answers: [started, message('Thinking.'), message('{"defects":["a"]}'), completed],
    expected: { generationId: 'thread-1', model: 'some-model', provider: 'Codex 9.8.7' },
  },
];

describe.each(tools)('$command', ({ command, client, answers, expected }) => {
  it('thinks less only if the question says so', async () => {
    install(command, print(answers));
    const readEffort = () => {
      const { args, env } = readCall();
      return env.CLAUDE_CODE_EFFORT_LEVEL ?? args.find((one) => one.startsWith('model_reasoning_effort'));
    };
    vi.stubEnv('CLAUDE_CODE_EFFORT_LEVEL', undefined);
    await client.ask(question, signal);
    expect(readEffort()).toBeUndefined();
    await client.ask({ ...question, effort: 'low' }, signal);
    expect(readEffort()).toContain('low');
  });

  it('returns the answer and what it used, without a cost', async () => {
    install(command, `console.log('A warning.'); ${print([{ type: 'something.new' }, ...answers])}`);

    expect(await client.ask(question, signal)).toEqual({
      answer: { defects: ['a'] },
      usage: {
        requestedModel: 'some-model',
        inputTokens: 100,
        cachedInputTokens: 70,
        outputTokens: 5,
        cost: null,
        durationMs: expect.any(Number),
        ...expected,
      },
    });
  });

  it('NFR-SEC-009: passes the code only through standard input, in an empty folder', async () => {
    install(command, print(answers));
    await client.ask(question, signal);

    const call = readCall();
    expect(call.input).toBe(CODE);
    expect(JSON.stringify([call.args, call.env, call.files])).not.toContain('PRIVATE-CODE');
    expect(call.cwdFiles).toEqual([]);
    expect(() => readFileSync(call.cwd)).toThrow(/ENOENT/);
  });

  it('NFR-SEC-009: keeps the secrets of Slopslap from the tool', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'secret-key');
    vi.stubEnv('SOMETHING_NEW', 'secret-too');
    install(command, print(answers));
    await client.ask(question, signal);

    const { env } = readCall();
    expect(env.HOME).toBe(process.env.HOME);
    for (const name of ['DATABASE_URL', 'REDIS_URL', 'GITHUB_APP_PRIVATE_KEY_PATH', 'OPENROUTER_API_KEY', 'SOMETHING_NEW']) {
      expect(process.env[name]).toBeTruthy();
      expect(env).not.toHaveProperty(name);
    }
  });

  it('does not repeat what the tool printed if it ends without a result', async () => {
    install(command, `console.log(input); console.error(input); process.exit(1);`);

    const error = await failureOf(client);
    expect(error).toBeInstanceOf(InferenceError);
    expect(error).not.toBeInstanceOf(TransientInferenceError);
    expect(error.message).not.toContain('PRIVATE-CODE');
  });

  it('reports a tool that is not installed', async () => {
    vi.stubEnv('PATH', join(directory, 'bin'));
    expect((await failureOf(client)).message).toMatch(/cannot be started/);
  });

  it('stops the tool and what it started when the review is cancelled', async () => {
    const alive = join(directory, 'pids');
    install(
      command,
      `const child = require('node:child_process').spawn('sleep', ['60']);
       fs.writeFileSync(${JSON.stringify(alive)}, process.pid + ' ' + child.pid);
       setInterval(() => {}, 1000);`,
    );
    const controller = new AbortController();
    const asked = client.ask(question, controller.signal);
    const pids = await vi.waitFor(() => {
      const found = readFileSync(alive, 'utf8').split(' ').map(Number);
      expect(found).toHaveLength(2);
      return found;
    }, 5000);
    controller.abort(new Error('Cancelled'));

    await expect(asked).rejects.toThrow('Cancelled');
    await vi.waitFor(() => {
      for (const pid of pids) expect(isRunning(pid)).toBe(false);
    });
  });
});

/** A process that ended can stay visible until its parent notices. */
function isRunning(pid: number): boolean {
  try {
    return !/^State:\s+Z/m.test(readFileSync(`/proc/${pid}/status`, 'utf8'));
  } catch {
    return false;
  }
}

it('starts at most four tools at the same time', async () => {
  const log = join(directory, 'log');
  writeFileSync(log, '');
  install(
    'claude',
    `fs.appendFileSync(${JSON.stringify(log)}, '+');
     setTimeout(() => { fs.appendFileSync(${JSON.stringify(log)}, '-'); ${print([init, said(), result()])} }, 200);`,
  );
  await Promise.all(Array.from({ length: 10 }, () => new ClaudeCodeClient().ask(question, signal)));

  let running = 0;
  const counts = [...readFileSync(log, 'utf8')].map((sign) => (running += sign === '+' ? 1 : -1));
  expect(counts).toHaveLength(20);
  expect(Math.max(...counts)).toBeLessThanOrEqual(4);
});

describe('Claude Code', () => {
  const client = new ClaudeCodeClient();

  it('NFR-SEC-009: starts without tools and without the settings of the user', async () => {
    install('claude', print([init, said(), result()]));
    await client.ask(question, signal);

    const call = readCall();
    expect(optionOf(call, '--tools')).toBe('');
    expect(call.args).toEqual(expect.arrayContaining(['--safe-mode', '--strict-mcp-config', '--no-session-persistence']));
    expect(optionOf(call, '--system-prompt')).toBe('Find defects.');
    expect(JSON.parse(optionOf(call, '--json-schema')!)).toMatchObject({ type: 'object', required: ['defects'] });
    // Claude Code refuses a schema with this field.
    expect(optionOf(call, '--json-schema')).not.toContain('$schema');
    expect(call.env.CLAUDE_CODE_MAX_OUTPUT_TOKENS).toBe('1000');
  });

  it('waits until the limit of the plan ends', async () => {
    const resetsAt = Math.floor(Date.now() / 1000) + 7200;
    const limit = { type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt } };
    install('claude', print([limit, ...reported('rate_limit')]));

    const error = await failureOf(client);
    expect(error).toBeInstanceOf(TransientInferenceError);
    expect((error as TransientInferenceError).retryAfterMs).toBeGreaterThan(7_100_000);
    expect((error as TransientInferenceError).retryAfterMs).toBeLessThanOrEqual(7_200_000);
  });

  it.each([
    ['server_error', true],
    ['rate_limit', true],
    ['unknown', true],
    ['authentication_failed', false],
    ['billing_error', false],
    ['model_not_found', false],
  ])('treats the error %s as temporary: %s', async (name, isTransient) => {
    install('claude', print(reported(name)));

    const error = await failureOf(client);
    expect(error).toBeInstanceOf(InferenceError);
    expect(error instanceof TransientInferenceError).toBe(isTransient);
  });

  it('tells a cut-off answer apart from one in the wrong form', async () => {
    install('claude', print(reported('max_output_tokens')));
    const cutOff = await failureOf(client);
    expect(cutOff).toBeInstanceOf(CutOffAnswerError);
    expect((cutOff as CutOffAnswerError).usage.outputTokens).toBe(5);

    for (const wrong of [
      { structured_output: { defects: 'none' } },
      { structured_output: undefined },
      { structured_output: undefined, is_error: true, subtype: 'error_max_turns' },
    ]) {
      install('claude', print([init, said(), result(wrong)]));
      const error = await failureOf(client);
      expect(error).toBeInstanceOf(UnusableAnswerError);
      expect(error).not.toBeInstanceOf(CutOffAnswerError);
    }
  });
});

describe('Codex', () => {
  const client = new CodexClient();

  it('NFR-SEC-009: starts without tools and without the settings of the user', async () => {
    install('codex', print([started, message('{"defects":[]}'), completed]));
    await client.ask(question, signal);

    const call = readCall();
    const disabled = call.args.filter((_, index) => call.args[index - 1] === '--disable');
    expect(disabled).toEqual(expect.arrayContaining(['shell_tool', 'unified_exec', 'hooks', 'plugins', 'apps']));
    expect(optionOf(call, '--sandbox')).toBe('read-only');
    expect(optionOf(call, '--web-search')).toBe('disabled');
    expect(call.args).toEqual(
      expect.arrayContaining(['--ephemeral', '--ignore-user-config', '--ignore-rules', 'approval_policy="never"']),
    );
    expect(call.files['instructions.md']).toBe('Find defects.');
    expect(JSON.parse(call.files['schema.json']!)).toMatchObject({ type: 'object', additionalProperties: false });
  });

  it('waits if the limit of the plan is reached', async () => {
    install('codex', print(failed("You've hit your usage limit. Try again at 3:41 PM.")));
    expect((await failureOf(client)) as TransientInferenceError).toMatchObject({ retryAfterMs: 9_000_000 });
  });

  it.each([
    ['exceeded retry limit, last status: 429 Too Many Requests', true],
    ['unexpected status 503 Service Unavailable: busy', true],
    ['stream disconnected before completion', true],
    ['unexpected status 401 Unauthorized: PRIVATE-CODE', false],
    ['unexpected status 400 Bad Request: PRIVATE-CODE', false],
  ])('classifies "%s"', async (text, isTransient) => {
    install('codex', print(failed(text)));

    const error = await failureOf(client);
    expect(error).toBeInstanceOf(InferenceError);
    expect(error instanceof TransientInferenceError).toBe(isTransient);
    expect(error.message).not.toContain('PRIVATE-CODE');
  });

  it('keeps the usage of an answer in the wrong form', async () => {
    install('codex', print([started, message('Sorry, no.'), completed]));
    const error = await failureOf(client);
    expect(error).toBeInstanceOf(UnusableAnswerError);
    expect((error as UnusableAnswerError).usage.inputTokens).toBe(100);
  });
});

describe('the choice of the AI', () => {
  it('uses OpenRouter unless something else is chosen', () => {
    expect(connectAi(readAiSettings({ OPENROUTER_API_KEY: 'key' }))).toBeInstanceOf(InferenceClient);
    expect(connectAi(readAiSettings({ REVIEW_AI: 'claude-code' }))).toBeInstanceOf(ClaudeCodeClient);
    expect(connectAi(readAiSettings({ REVIEW_AI: 'codex' }))).toBeInstanceOf(CodexClient);
  });

  it('needs a key only for OpenRouter, and rejects unknown names', () => {
    expect(() => readAiSettings({})).toThrow('OPENROUTER_API_KEY is required');
    expect(() => readAiSettings({ REVIEW_AI: 'Claude' })).toThrow('REVIEW_AI must be one of');
  });
});
