import { defineConfig } from 'vitest/config';
import base from './vitest.config.js';

// Changes a Kubernetes cluster. Only scripts/kubernetes-test.sh starts it.
export default defineConfig({
  plugins: base.plugins,
  test: {
    include: ['bench/*.rehearsal.ts'],
    disableConsoleIntercept: true,
    testTimeout: 10 * 60 * 1000,
    hookTimeout: 5 * 60 * 1000,
    // Each step continues where the one before ended.
    bail: 1,
  },
});
