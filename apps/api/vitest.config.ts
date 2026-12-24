import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// Vitest transpiles with a bundler that does not emit decorator metadata.
// NestJS dependency injection needs that metadata, so SWC compiles the tests.
export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    // DATABASE_URL is set in test/setup-database.ts. No test contacts GitHub.
    env: {
      API_URL: 'http://localhost:3000',
      WEB_URL: 'http://localhost:3001',
      BETTER_AUTH_SECRET: 'test-only-secret-that-is-long-enough',
      GITHUB_CLIENT_ID: 'test-client-id',
      GITHUB_CLIENT_SECRET: 'test-client-secret',
    },
    globalSetup: ['test/setup-database.ts'],
    include: ['src/**/*.spec.ts', 'test/**/*.spec.ts'],
  },
});
