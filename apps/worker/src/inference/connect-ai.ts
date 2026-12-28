import { ConfigError, requireValue } from '@slopslap/backend';
import { ClaudeCodeClient } from './claude-code-client.js';
import { CodexClient } from './codex-client.js';
import { InferenceClient } from './inference-client.js';

const REVIEW_AIS = ['openrouter', 'claude-code', 'codex'] as const;
export type ReviewAi = (typeof REVIEW_AIS)[number];

export interface AiSettings {
  /** What asks the model: OpenRouter, or an AI tool that is installed on this machine. */
  reviewAi: ReviewAi;
  /** Null if an installed tool is used. */
  openRouterApiKey: string | null;
}

export function readAiSettings(env: NodeJS.ProcessEnv): AiSettings {
  const reviewAi = REVIEW_AIS.find((name) => name === (env.REVIEW_AI || 'openrouter'));
  if (!reviewAi) throw new ConfigError(`REVIEW_AI must be one of ${REVIEW_AIS.join(', ')}.`);
  const usesKey = reviewAi === 'openrouter';
  return { reviewAi, openRouterApiKey: usesKey ? requireValue('OPENROUTER_API_KEY', env.OPENROUTER_API_KEY) : null };
}

/** Every request that contains code goes through the returned client (ADR 0021). */
export function connectAi({ reviewAi, openRouterApiKey }: AiSettings): Pick<InferenceClient, 'ask'> {
  if (reviewAi === 'claude-code') return new ClaudeCodeClient();
  if (reviewAi === 'codex') return new CodexClient();
  return new InferenceClient(requireValue('OPENROUTER_API_KEY', openRouterApiKey ?? undefined));
}
