import { CLAUDE_CODE } from '../inference/claude-code-client.js';
import { CODEX } from '../inference/codex-client.js';
import { InferenceError } from '../inference/inference-client.js';
import { PrivateEndpoints } from '../inference/private-endpoints.js';
import { readVersion, runTool } from '../inference/run-tool.js';
import type { ToolName } from './connect-ai-tool.js';

const TIMEOUT_MS = 20 * 1000;

/** A model that the operator can choose. */
export type Model = { id: string; name: string; note: string };

export interface FoundTool {
  name: 'claudeCode' | 'codex' | 'openrouter';
  version: string | null;
  isSignedIn: boolean;
  /** The recommended one first. */
  models: Model[];
}

/** Claude Code has no command that lists its models. These short names always mean the newest version of each. */
const CLAUDE_MODELS: Model[] = [
  { id: 'sonnet', name: 'Claude Sonnet', note: 'Good results at a moderate use of your plan' },
  { id: 'opus', name: 'Claude Opus', note: 'More thorough, and uses more of your plan' },
  { id: 'fable', name: 'Claude Fable', note: 'For the hardest work, and uses the most of your plan' },
  { id: 'haiku', name: 'Claude Haiku', note: 'Fast and simple' },
];

const TOOLS = {
  claudeCode: { tool: CLAUDE_CODE, status: ['auth', 'status'], list: async () => CLAUDE_MODELS },
  codex: { tool: CODEX, status: ['login', 'status'], list: listCodexModels },
};

/** Find what can review on this machine. Asking the tools whether somebody is signed in costs nothing. */
export async function findAiTools(): Promise<FoundTool[]> {
  const [claudeCode, codex, openRouter] = await Promise.all([
    findAiTool('claudeCode'),
    findAiTool('codex'),
    listOpenRouterModels(),
  ]);
  return [claudeCode, codex, ...(openRouter ? [openRouter] : [])];
}

export async function findAiTool(name: ToolName): Promise<FoundTool> {
  const { tool, status, list } = TOOLS[name];
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  try {
    const version = (await readVersion(tool, signal)) ?? null;
    const [{ hasSucceeded }, models] = await Promise.all([
      runTool({ ...tool, args: status, input: '' }, signal),
      version === null ? [] : list(signal),
    ]);
    // An API key in the environment replaces the sign-in, and Codex does not count it.
    const hasKey = tool.variables.some((variable) => /_API_KEY$/.test(variable) && process.env[variable]);
    return { name, version, isSignedIn: version !== null && (hasSucceeded || hasKey), models };
  } catch (error) {
    if (!(error instanceof InferenceError) && !signal.aborted) throw error;
    return { name, version: null, isSignedIn: false, models: [] };
  }
}

interface CodexModel {
  slug: string;
  display_name?: string;
  description?: string;
  visibility?: string;
  priority?: number;
}

/** Codex knows which models the account can use. An old version without this command lists none. */
async function listCodexModels(signal: AbortSignal): Promise<Model[]> {
  const { output } = await runTool({ ...CODEX, args: ['debug', 'models'], input: '' }, signal);
  try {
    const { models } = JSON.parse(output) as { models: CodexModel[] };
    return models
      .filter(({ slug, visibility }) => typeof slug === 'string' && visibility === 'list')
      .toSorted((a, b) => (a.priority ?? Infinity) - (b.priority ?? Infinity))
      .map(({ slug, display_name, description }) => ({ id: slug, name: display_name ?? slug, note: description ?? '' }));
  } catch {
    return [];
  }
}

/** Undefined if OpenRouter does not answer, so that the last list stays. */
async function listOpenRouterModels(): Promise<FoundTool | undefined> {
  try {
    const models = await new PrivateEndpoints().list(AbortSignal.timeout(TIMEOUT_MS));
    return {
      name: 'openrouter',
      version: null,
      isSignedIn: false,
      models: models.map(({ id, name }) => ({ id, name, note: id })).toSorted((a, b) => a.name.localeCompare(b.name)),
    };
  } catch {
    return undefined;
  }
}
