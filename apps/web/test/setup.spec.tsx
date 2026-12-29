import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiForm } from '../src/components/ai-choice.js';
import { ShortDisclosure } from '../src/components/data-disclosure.js';
import { SetupSteps } from '../src/components/setup-panel.js';
import type { SignedInUser } from '../src/lib/session.js';
import {
  type AiSettings,
  becomeOperator,
  chooseAi,
  currentStep,
  enterGitHubApp,
  readSetupCode,
  type ReviewAi,
  fetchSetupPatiently,
  type SetupStatus,
  testAi,
} from '../src/lib/setup.js';

const API = 'https://api.example.com';
const nothing: SetupStatus = { isGuided: true, hasCode: false, hasGitHubApp: false, hasOperator: false, hasAi: false };
const operator = { id: '1', name: 'Alice', isOperator: true, reviewAi: null };

afterEach(() => vi.unstubAllGlobals());

describe('FR-SETUP-002: the steps', () => {
  it.each([
    [{}, 'code'],
    [{ hasCode: true }, 'github'],
    // The code expired before somebody became the operator.
    [{ hasGitHubApp: true }, 'code'],
    [{ hasCode: true, hasGitHubApp: true }, 'operator'],
    // From here on, the code has no use.
    [{ hasGitHubApp: true, hasOperator: true }, 'ai'],
    [{ hasGitHubApp: true, hasOperator: true, hasAi: true }, 'done'],
  ] as const)('%j leads to %s', (done, step) => {
    expect(currentStep({ ...nothing, ...done })).toBe(step);
  });

  const show = (setup: Partial<SetupStatus>, user: SignedInUser | null = null, apiUrl = API, problem?: string, ai?: AiSettings) =>
    renderToStaticMarkup(
      <SetupSteps
        apiUrl={apiUrl}
        setup={{ ...nothing, ...setup }}
        user={user}
        ai={ai}
        appProblem={problem}
        signInFailed={false}
        onChange={async () => {}}
      />,
    );

  it('offers webhooks only if GitHub could reach the API', () => {
    expect(show({ hasCode: true })).toContain('receivesWebhooks');
    expect(show({ hasCode: true }, null, 'http://192.168.1.5:3000')).not.toContain('receivesWebhooks');
  });

  it('explains why the App was not connected', () => {
    expect(show({ hasCode: true }, null, API, 'expired')).toContain('setup code expired');
    expect(show({ hasCode: true }, null, API, '<b>x')).toContain('could not be connected');
  });

  it('asks for the sign-in before anybody becomes the operator', () => {
    const setup = { hasCode: true, hasGitHubApp: true };
    expect(show(setup)).toContain('Sign in with GitHub');
    // From here on, nobody has to click.
    expect(show(setup, { ...operator, isOperator: false })).toContain('Welcome, Alice');
  });

  it('shows three steps, and marks the current one', () => {
    const current = (setup: Partial<SetupStatus>) => /aria-current="step".*?<h2[^>]*>([^<]*)/.exec(show(setup, operator))?.[1];
    expect(current({})).toBe('Confirm that this is your server');
    expect(current({ hasCode: true })).toBe('Connect GitHub');
    expect(current({ hasCode: true, hasGitHubApp: true })).toBe('Sign in');
    expect(current({ hasGitHubApp: true, hasOperator: true })).toBe('Choose the AI');
    expect(current({ hasGitHubApp: true, hasOperator: true, hasAi: true })).toBe('Choose repositories');
  });

  it('says what came out of the finished steps', () => {
    const done = { hasGitHubApp: true, hasOperator: true, hasAi: true };
    const ai: AiSettings = {
      ...{ isGuided: true, installUrl: null, isScanning: false, toolSetup: null, check: null },
      chosen: { reviewAi: 'claudeCode', reviewModel: 'm' },
      tools: [{ name: 'claudeCode', version: '1', isSignedIn: true, models: [{ id: 'm', name: 'Large', note: '' }] }],
    };
    const html = show(done, operator, API, undefined, ai);
    expect(html).toContain('Signed in as Alice');
    expect(html).toContain('Claude Code · Large');
    expect(html).not.toContain('Codex');
    // Others learn who gets the code, but not the model.
    expect(show(done, { ...operator, isOperator: false, reviewAi: 'codex' })).toContain('>Codex<');
    expect(show(done)).toContain('The operator has chosen one.');
  });

  it('still names who gets the code in the short reminder', () => {
    const short = (reviewAi: ReviewAi) => renderToStaticMarkup(<ShortDisclosure reviewAi={reviewAi} />);
    expect(short('claudeCode')).toContain('goes to Anthropic, which may keep it or train on it');
    expect(short('openrouter')).toContain('through OpenRouter, only to providers that do not keep it');
    expect(short('codex')).toContain('How long they keep it');
  });

  it('takes the code from the setup link', () => {
    expect(readSetupCode('http://localhost:4400/setup#code=abc123 ')).toBe('abc123');
    expect(readSetupCode(' abc123')).toBe('abc123');
  });

  it('shows the choice of the AI only to the operator', () => {
    const setup = { hasGitHubApp: true, hasOperator: true };
    expect(show(setup)).toContain('Sign in as the operator');
    expect(show(setup, { ...operator, isOperator: false })).toContain('has not finished this step');
  });
});

describe('FR-SETUP-003: the choice of the AI', () => {
  const models = [
    { id: 'sonnet', name: 'Claude Sonnet', note: 'Good' },
    { id: 'opus', name: 'Claude Opus', note: 'Thorough' },
  ];
  const settings: AiSettings = {
    isGuided: true,
    installUrl: null,
    chosen: null,
    tools: [
      { name: 'claudeCode', version: '2.1.0', isSignedIn: true, models },
      { name: 'codex', version: null, isSignedIn: false, models: [] },
    ],
    isScanning: false,
    toolSetup: null,
    check: null,
  };
  const check = { id: 'c', reviewAi: 'claudeCode' as const, reviewModel: 'sonnet', isFinished: true, failure: null };
  const show = (more: Partial<AiSettings> = {}, isLate = false) =>
    renderToStaticMarkup(
      <AiForm
        settings={{ ...settings, ...more }}
        isLate={isLate}
        onScan={async () => {}}
        onSetUp={async () => {}}
        onTest={async () => {}}
        onChoose={async () => {}}
      />,
    );

  const codex = (version: string | null) => [{ name: 'codex' as const, version, isSignedIn: false, models: [] }];

  it('starts with the tool that is ready, and with a model', () => {
    const html = show();
    expect(html).toMatch(/checked="" value="claudeCode"/);
    expect(html).toContain('Ready · 2.1.0');
    expect(html).toContain('Not installed');
    expect(html).toContain('Claude Sonnet');
    expect(html).toContain('Agree and use Claude Code');
    const onlyCodex = [{ name: 'codex' as const, version: '1.0.0', isSignedIn: true, models: [{ id: 'm', name: 'M', note: '' }] }];
    expect(show({ tools: onlyCodex })).toContain('Agree and use Codex');
    expect(show({ tools: [], isScanning: true })).toContain('Looking…');
  });

  it('lets nobody type the name of a model, but keeps one that is in use', () => {
    expect(show()).not.toContain('name="reviewModel"');
    expect(show({ chosen: { reviewAi: 'claudeCode', reviewModel: 'claude-old' } })).toContain('claude-old');
  });

  it('says who gets the code before the AI can be used', () => {
    const html = show();
    expect(html.indexOf('to Anthropic with your Claude Code account')).toBeGreaterThan(0);
    expect(html.indexOf('to Anthropic with your')).toBeLessThan(html.indexOf('Agree and use'));
    expect(html).toContain('How long they keep it');
  });

  it('installs a tool and signs in to it', () => {
    const chosen = { reviewAi: 'codex' as const, reviewModel: 'm' };
    const toolSetup = { tool: 'codex' as const, signInUrl: null, isFinished: false, failure: null };
    expect(show({ chosen, tools: codex(null) })).toContain('Install Codex');
    expect(show({ chosen, tools: codex('1.0.0') })).toContain('Sign in to Codex');
    expect(show({ chosen, tools: codex('1.0.0') })).not.toContain('Agree and use');
    expect(show({ chosen, tools: codex(null), toolSetup })).toContain('Installing Codex');
    const signInUrl = 'https://auth.openai.com/oauth/authorize';
    const waiting = show({ chosen, tools: codex('1.0.0'), toolSetup: { ...toolSetup, signInUrl } });
    expect(waiting).toContain(`href="${signInUrl}"`);
    expect(waiting).toContain('Continue with ChatGPT');
    const failed = { ...toolSetup, isFinished: true, failure: 'install' as const };
    expect(show({ chosen, tools: codex(null), toolSetup: failed })).toContain('Codex could not be installed');
  });

  it('says how to continue without a list of models', () => {
    const chosen = { reviewAi: 'codex' as const, reviewModel: '' };
    const tools = [{ name: 'codex' as const, version: '0.1.0', isSignedIn: true, models: [] }];
    expect(show({ chosen, tools })).toContain('Run codex update');
  });

  it('offers nothing to use while the test runs, and explains a failure', () => {
    expect(show({ check: { ...check, isFinished: false } })).toContain('Testing the model…');
    expect(show({ check: { ...check, isFinished: false } })).not.toContain('Agree and use');
    const failed = show({ check: { ...check, failure: 'rejected' } });
    expect(failed).toContain('Claude Sonnet cannot be used');
    expect(failed).toContain('may not include this model');
  });

  it('says that the worker may not run', () => {
    expect(show({ isScanning: true }, true)).toContain('The worker does not answer');
  });
});

describe('requests', () => {
  const answer = (status: number, body?: object) =>
    vi.stubGlobal('fetch', vi.fn(async () => new Response(body && JSON.stringify(body), { status })));

  it('waits while the API starts again', async () => {
    const fetch = vi.fn().mockRejectedValueOnce(new TypeError()).mockResolvedValueOnce(Response.json(nothing));
    vi.stubGlobal('fetch', fetch);
    expect(await fetchSetupPatiently(API, 3, 1)).toEqual(nothing);
    fetch.mockRejectedValue(new TypeError());
    await expect(fetchSetupPatiently(API, 3, 1)).rejects.toThrow('could not be reached');
    expect(fetch).toHaveBeenCalledTimes(5);
  });

  it('explains refusals', async () => {
    answer(422, { reason: 'permissions' });
    await expect(enterGitHubApp(API, {})).rejects.toThrow('does not have all permissions');
    answer(409);
    await expect(becomeOperator(API)).rejects.toThrow('Somebody else');
    await expect(chooseAi(API, 'c')).rejects.toThrow('Try again');
    answer(400);
    await expect(testAi(API, { reviewAi: 'openrouter', reviewModel: '', openRouterApiKey: '' })).rejects.toThrow('API key');
  });
});
