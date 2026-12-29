import { AccessError, RequestError, send } from './request';

export type ReviewAi = 'claudeCode' | 'codex' | 'openrouter';

export const AI_NAMES: Record<ReviewAi, string> = {
  claudeCode: 'Claude Code',
  codex: 'Codex',
  openrouter: 'OpenRouter',
};

/** Which steps are done. */
export interface SetupStatus {
  /** False if the environment of the server configures everything. */
  isGuided: boolean;
  /** This browser entered the setup code within the last hour. */
  hasCode: boolean;
  hasGitHubApp: boolean;
  hasOperator: boolean;
  hasAi: boolean;
}

export type SetupStep = 'code' | 'github' | 'operator' | 'ai' | 'done';

/** The AI tools that Slopslap can install and sign in to. */
export type ToolName = Exclude<ReviewAi, 'openrouter'>;

/** A model that can be chosen. */
export interface Model {
  id: string;
  name: string;
  note: string;
}

export interface AiSettings {
  isGuided: boolean;
  /** Where to install the GitHub App. */
  installUrl: string | null;
  chosen: { reviewAi: ReviewAi; reviewModel: string } | null;
  tools: { name: ReviewAi; version: string | null; isSignedIn: boolean; models: Model[] }[];
  isScanning: boolean;
  /** The last request to install a tool or to sign in to it. */
  toolSetup: {
    tool: ReviewAi;
    /** The page of the provider, once the tool has asked for it. */
    signInUrl: string | null;
    isFinished: boolean;
    failure: 'install' | 'signIn' | null;
  } | null;
  check: {
    id: string;
    reviewAi: ReviewAi;
    reviewModel: string;
    isFinished: boolean;
    failure: 'unavailable' | 'rejected' | 'unroutable' | 'unusable' | null;
  } | null;
}

export interface AiEntry {
  reviewAi: ReviewAi;
  reviewModel: string;
  /** Empty to keep the saved one. */
  openRouterApiKey: string;
}

export function isFinished({ hasGitHubApp, hasOperator, hasAi }: SetupStatus): boolean {
  return hasGitHubApp && hasOperator && hasAi;
}

/** The first step that is not done. The code is only needed until somebody is the operator. */
export function currentStep(status: SetupStatus): SetupStep {
  if (isFinished(status)) return 'done';
  if (status.hasOperator) return 'ai';
  if (!status.hasCode) return 'code';
  return status.hasGitHubApp ? 'operator' : 'github';
}

export async function fetchSetup(apiUrl: string): Promise<SetupStatus> {
  const response = await send(`${apiUrl}/setup`, {});
  if (!response.ok) throw unexpected(response);
  return response.json();
}

/** The API starts again after the GitHub App is connected, so it can be away for some seconds. */
export async function fetchSetupPatiently(apiUrl: string, attempts = 10, pauseMs = 1000): Promise<SetupStatus> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fetchSetup(apiUrl);
    } catch (error) {
      if (attempt >= attempts) throw error;
      await new Promise((resolve) => setTimeout(resolve, pauseMs));
    }
  }
}

const CODE_EXPIRED = 'Open the setup link again. It is valid for one hour in this browser.';

/** Find the code in the setup link, or in what somebody pasted. The part after "#" never leaves the browser by itself. */
export function readSetupCode(text: string): string {
  return (text.split('#code=')[1] ?? text).trim();
}

export async function enterCode(apiUrl: string, code: string): Promise<void> {
  const response = await change(apiUrl, '/setup/code', { code });
  if (response.status === 403 || response.status === 400) throw new RequestError('This link is not valid for this server.');
  if (response.status === 409) throw new RequestError('Somebody else has finished this step. Reload the page.');
  if (!response.ok) throw unexpected(response);
}

/** Return the page on GitHub that creates the App, and what to send there. */
export async function describeGitHubApp(
  apiUrl: string,
  organization: string,
  receivesWebhooks: boolean,
): Promise<{ page: string; manifest: string }> {
  const response = await change(apiUrl, '/setup/github-app', { organization, receivesWebhooks });
  if (response.status === 400) throw new RequestError('This is not the name of a GitHub organization.');
  if (response.status === 403) throw new RequestError(CODE_EXPIRED);
  if (!response.ok) throw unexpected(response);
  return response.json();
}

const APP_PROBLEMS: Record<string, string> = {
  expired: 'The setup code expired while you were on GitHub, or another browser started this. Try again.',
  invalid: 'GitHub did not accept the values. Make sure that they belong to the same App.',
  permissions: 'The App does not have all permissions that Slopslap needs.',
  unavailable: 'GitHub did not answer. Try again in a few minutes.',
};

export function describeAppProblem(reason: string): string {
  return APP_PROBLEMS[reason] ?? 'The GitHub App could not be connected. Try again.';
}

export async function enterGitHubApp(apiUrl: string, values: Record<string, string>): Promise<void> {
  const response = await change(apiUrl, '/setup/github-app/manual', values);
  if (response.status === 422) throw new RequestError(describeAppProblem((await response.json()).reason));
  if (response.status === 400) {
    throw new RequestError('Fill in the App ID as a number. A webhook secret needs at least 32 characters.');
  }
  if (response.status === 403) throw new RequestError(CODE_EXPIRED);
  if (!response.ok) throw unexpected(response);
}

export async function forgetGitHubApp(apiUrl: string): Promise<void> {
  const response = await change(apiUrl, '/setup/github-app/forget');
  if (response.status === 403) throw new RequestError(CODE_EXPIRED);
  if (!response.ok) throw unexpected(response);
}

export async function becomeOperator(apiUrl: string): Promise<void> {
  const response = await change(apiUrl, '/setup/operator');
  if (response.status === 403) throw new RequestError(CODE_EXPIRED);
  if (response.status === 409) throw new RequestError('Somebody else is the operator already. Reload the page.');
  if (!response.ok) throw unexpected(response);
}

export async function fetchAiSettings(apiUrl: string): Promise<AiSettings> {
  const response = await send(`${apiUrl}/operations/ai`, {});
  if (response.status === 404) throw new AccessError('Only the operator can choose the AI.');
  if (!response.ok) throw unexpected(response);
  return response.json();
}

/** Ask the worker which AI tools its machine has. */
export async function findAiTools(apiUrl: string): Promise<void> {
  const response = await change(apiUrl, '/operations/ai/scan');
  if (!response.ok) throw unexpected(response);
}

/** Ask the worker to install a tool if it is missing, and to start its sign-in. */
export async function setUpTool(apiUrl: string, tool: ToolName): Promise<void> {
  const response = await change(apiUrl, '/operations/ai/tools', { tool });
  if (!response.ok) throw unexpected(response);
}

/** Ask the worker to send a test request to the model. */
export async function testAi(apiUrl: string, entry: AiEntry): Promise<void> {
  const response = await change(apiUrl, '/operations/ai/checks', entry);
  if (response.status === 400) {
    throw new RequestError(
      entry.reviewAi === 'openrouter'
        ? 'Enter an API key and choose a model.'
        : 'Choose a model.',
    );
  }
  if (!response.ok) throw unexpected(response);
}

export async function chooseAi(apiUrl: string, checkId: string): Promise<void> {
  const response = await change(apiUrl, '/operations/ai', { checkId, hasConfirmed: true }, 'PUT');
  if (response.status === 409) throw new RequestError('The test is out of date. Try again.');
  if (!response.ok) throw unexpected(response);
}

export function describeCheckFailure(
  failure: NonNullable<NonNullable<AiSettings['check']>['failure']>,
  reviewAi: ReviewAi,
): string {
  const name = AI_NAMES[reviewAi];
  if (failure === 'unavailable') return `${name} did not answer in time, or the limit of your plan is reached. Try again later.`;
  if (failure === 'unroutable') return 'No provider of this model meets the privacy rules of Slopslap. Choose another model.';
  if (failure === 'unusable') return 'The model answered in the wrong form, so it cannot review. Choose another model.';
  return reviewAi === 'openrouter'
    ? 'OpenRouter rejected the request. Check the API key and its credit, or choose another model.'
    : `${name} rejected the request. Your plan may not include this model, so choose another one.`;
}

function change(apiUrl: string, path: string, body: object = {}, method = 'POST'): Promise<Response> {
  return send(`${apiUrl}${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function unexpected({ status }: Response): Error {
  return new Error(`The request failed: HTTP ${status}`);
}
