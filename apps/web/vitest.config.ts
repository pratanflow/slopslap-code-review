import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Mirror the "@/*" path alias from tsconfig.json so tests resolve the same imports as Next.js.
export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  test: {
    include: ['test/**/*.spec.{ts,tsx}'],
  },
});
