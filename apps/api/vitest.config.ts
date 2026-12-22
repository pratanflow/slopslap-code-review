import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// Vitest transpiles with a bundler that does not emit decorator metadata.
// NestJS dependency injection needs that metadata, so SWC compiles the tests.
export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    globalSetup: ['test/setup-database.ts'],
    include: ['src/**/*.spec.ts', 'test/**/*.spec.ts'],
  },
});
