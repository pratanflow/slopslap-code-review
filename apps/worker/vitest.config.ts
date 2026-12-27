import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// Vitest transpiles with a bundler that does not emit decorator metadata.
// NestJS dependency injection needs that metadata, so SWC compiles the tests.
export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    // DATABASE_URL and GITHUB_APP_PRIVATE_KEY_PATH are set in test/setup-database.ts.
    // Redis database 2: the API tests use 1 and may run at the same time.
    env: {
      REDIS_URL: 'redis://localhost:6379/2',
      WEB_URL: 'http://localhost:3001',
      GITHUB_APP_ID: '1',
      OPENROUTER_API_KEY: 'test-key',
      REVIEW_MODEL: 'lab/model',
    },
    // The test files share one database.
    fileParallelism: false,
    globalSetup: ['test/setup-database.ts'],
    include: ['src/**/*.spec.ts', 'test/**/*.spec.ts'],
  },
});
