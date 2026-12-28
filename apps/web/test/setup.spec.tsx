import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiForm } from '../src/components/ai-choice.js';
import { SetupSteps } from '../src/components/setup-panel.js';
import {
  type AiSettings,
  becomeOperator,
  chooseAi,
  currentStep,
  enterGitHubApp,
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

  const show = (setup: Partial<SetupStatus>, user: typeof operator | null = null, apiUrl = API, problem?: string) =>
    renderToStaticMarkup(
      <SetupSteps
        apiUrl={apiUrl}
        setup={{ ...nothing, ...setup }}
        user={user}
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
    expect(show(setup)).not.toContain('Make me the operator');
    expect(show(setup, { ...operator, isOperator: false })).toContain('Make me the operator');
  });

  it('shows the choice of the AI only to the operator', () => {
    const setup = { hasGitHubApp: true, hasOperator: true };
    expect(show(setup)).toContain('Sign in as the operator');
    expect(show(setup, { ...operator, isOperator: false })).toContain('has not finished this step');
  });
});

describe('FR-SETUP-003: the choice of the AI', () => {
  const settings: AiSettings = {
    isGuided: true,
    installUrl: null,
    chosen: null,
    tools: [
      { name: 'claudeCode', version: '2.1.0', isSignedIn: true },
      { name: 'codex', version: null, isSignedIn: false },
    ],
    isScanning: false,
    check: null,
  };
  const check = { id: 'c', reviewAi: 'claudeCode' as const, reviewModel: 'sonnet', isFinished: true, failure: null };
  const show = (more: Partial<AiSettings> = {}, isLate = false) =>
    renderToStaticMarkup(
      <AiForm
        settings={{ ...settings, ...more }}
        isLate={isLate}
        onScan={async () => {}}
        onTest={async () => {}}
        onChoose={async () => {}}
      />,
    );

  it('shows what the machine has', () => {
    const html = show();
    expect(html).toContain('Ready · 2.1.0');
    expect(html).toContain('Not installed');
    expect(show({ tools: [{ name: 'codex', version: '1.0.0', isSignedIn: false }] })).toContain('Not signed in');
    expect(show({ tools: [], isScanning: true })).toContain('Looking…');
  });

  it('says how to sign in to a tool', () => {
    const chosen = { reviewAi: 'codex' as const, reviewModel: 'm' };
    const html = show({ chosen, tools: [{ name: 'codex', version: '1.0.0', isSignedIn: false }] });
    expect(html).toContain('codex login');
    expect(html).not.toContain('Test the model');
  });

  it('shows who gets the code before the AI can be used', () => {
    const html = show({ check });
    expect(html).toContain('through Claude Code');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Use sonnet/);
  });

  it('offers nothing to use while the test runs or after it failed', () => {
    expect(show({ check: { ...check, isFinished: false } })).toContain('Testing…');
    expect(show({ check: { ...check, isFinished: false } })).not.toContain('Use sonnet');
    const failed = show({ check: { ...check, failure: 'rejected' } });
    expect(failed).toContain('Check that it is signed in');
    expect(failed).not.toContain('Use sonnet');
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
    await expect(chooseAi(API, 'c')).rejects.toThrow('Test the model again');
    answer(400);
    await expect(testAi(API, { reviewAi: 'openrouter', reviewModel: '', openRouterApiKey: '' })).rejects.toThrow('API key');
  });
});
