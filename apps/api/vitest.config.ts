import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// Vitest transpiles with a bundler that does not emit decorator metadata.
// NestJS dependency injection needs that metadata, so SWC compiles the tests.
export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    // DATABASE_URL and GITHUB_APP_PRIVATE_KEY_PATH are set in test/setup-database.ts. No test contacts GitHub.
    env: {
      // Database 1, so tests never touch the development queue.
      REDIS_URL: 'redis://localhost:6379/1',
      API_URL: 'http://localhost:3000',
      WEB_URL: 'http://localhost:3001',
      BETTER_AUTH_SECRET: 'test-only-secret-that-is-long-enough',
      GITHUB_CLIENT_ID: 'test-client-id',
      GITHUB_CLIENT_SECRET: 'test-client-secret',
      GITHUB_APP_ID: '1',
      GITHUB_WEBHOOK_SECRET: 'test-only-webhook-secret-long-enough',
    },
    // Test files share one database, so run them one at a time.
    fileParallelism: false,
    globalSetup: ['test/setup-database.ts'],
    include: ['src/**/*.spec.ts', 'test/**/*.spec.ts'],
  },
});
