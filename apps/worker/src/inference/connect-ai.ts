import {
  type AiChoice,
  ConfigError,
  type PrismaClient,
  readAiChoice,
  readInstallation,
  requireValue,
  type ReviewAi,
} from '@slopslap/backend';
import type { WorkerConfig } from '../config/config.js';
import { ClaudeCodeClient } from './claude-code-client.js';
import { CodexClient } from './codex-client.js';
import { InferenceClient } from './inference-client.js';

/** What asks the model: OpenRouter, or an AI tool that is installed on this machine. */
export type AiSettings = Pick<AiChoice, 'reviewAi' | 'openRouterApiKey'>;

/** The names in the environment. */
const NAMES: Record<string, ReviewAi> = { openrouter: 'openrouter', 'claude-code': 'claudeCode', codex: 'codex' };

export function readAiSettings(env: NodeJS.ProcessEnv): AiSettings {
  const reviewAi = NAMES[env.REVIEW_AI || 'openrouter'];
  if (!reviewAi) throw new ConfigError(`REVIEW_AI must be one of ${Object.keys(NAMES).join(', ')}.`);
  const usesKey = reviewAi === 'openrouter';
  return { reviewAi, openRouterApiKey: usesKey ? requireValue('OPENROUTER_API_KEY', env.OPENROUTER_API_KEY) : null };
}

/** The operator can change the AI at any time. Work that has started keeps the one that it started with. */
export async function readAi(
  { ai, installationKey }: Pick<WorkerConfig, 'ai' | 'installationKey'>,
  prisma: PrismaClient,
): Promise<AiChoice> {
  const choice = ai ?? (installationKey && readAiChoice(await readInstallation(prisma), installationKey));
  if (!choice) throw new ConfigError('No AI is chosen yet.');
  return choice;
}

/** Every request that contains code goes through the returned client (ADR 0021). */
export function connectAi({ reviewAi, openRouterApiKey }: AiSettings): Pick<InferenceClient, 'ask'> {
  if (reviewAi === 'claudeCode') return new ClaudeCodeClient();
  if (reviewAi === 'codex') return new CodexClient();
  return new InferenceClient(requireValue('OPENROUTER_API_KEY', openRouterApiKey ?? undefined));
}
