import { defineConfig } from 'vitest/config';

// Starts the real Claude Code and Codex with a simulated model, so it needs both to be installed, but no account.
// Not part of the routine tests or CI, because the result depends on the installed versions (ADR 0021).
export default defineConfig({
  test: { include: ['live/ai-tools.check.ts'], testTimeout: 60_000, retry: 0, reporters: ['verbose'] },
});
