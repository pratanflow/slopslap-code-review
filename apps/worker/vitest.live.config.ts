import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// Sends synthetic code to a real model, which costs money. Never part of the routine tests or CI (NFR-MAINT-002).
export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    // The live check uses no queue and does not contact GitHub.
    env: { REDIS_URL: 'redis://localhost:6379/2', GITHUB_APP_ID: '1' },
    globalSetup: ['test/setup-database.ts'],
    include: ['live/**/*.live.ts'],
    // The checks share one database.
    fileParallelism: false,
    testTimeout: 10 * 60 * 1000,
    retry: 0,
    // Some reporters hide the output of checks that pass, but it is the result here.
    reporters: ['default'],
  },
});
