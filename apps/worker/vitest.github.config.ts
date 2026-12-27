import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// Writes comments on a real pull request and asks a real model. Never part of the routine tests or CI (NFR-MAINT-002).
export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    // The check uses no queue.
    env: { REDIS_URL: 'redis://localhost:6379/2' },
    globalSetup: ['live/setup-github.ts'],
    include: ['live/publication.github.ts'],
    testTimeout: 10 * 60 * 1000,
    // Each step needs the one before it.
    bail: 1,
    retry: 0,
    reporters: ['default'],
  },
});
