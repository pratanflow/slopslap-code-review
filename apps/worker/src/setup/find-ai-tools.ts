import type { AiTool } from '@slopslap/backend';
import { CLAUDE_CODE } from '../inference/claude-code-client.js';
import { CODEX } from '../inference/codex-client.js';
import { InferenceError } from '../inference/inference-client.js';
import { readVersion, runTool } from '../inference/run-tool.js';

const TIMEOUT_MS = 20 * 1000;

const TOOLS = [
  { name: 'claudeCode', tool: CLAUDE_CODE, status: ['auth', 'status'] },
  { name: 'codex', tool: CODEX, status: ['login', 'status'] },
] as const;

/** Find the AI tools of this machine. They only say whether somebody is signed in, and this costs nothing. */
export function findAiTools(): Promise<AiTool[]> {
  return Promise.all(
    TOOLS.map(async ({ name, tool, status }) => {
      const signal = AbortSignal.timeout(TIMEOUT_MS);
      try {
        const version = (await readVersion(tool, signal)) ?? null;
        const { hasSucceeded } = await runTool({ ...tool, args: [...status], input: '' }, signal);
        // An API key in the environment replaces the sign-in, and Codex does not count it.
        const hasKey = tool.variables.some((variable) => /_API_KEY$/.test(variable) && process.env[variable]);
        return { name, version, isSignedIn: version !== null && (hasSucceeded || hasKey) };
      } catch (error) {
        if (!(error instanceof InferenceError) && !signal.aborted) throw error;
        return { name, version: null, isSignedIn: false };
      }
    }),
  );
}
