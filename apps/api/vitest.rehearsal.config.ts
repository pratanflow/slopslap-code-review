import { mergeConfig } from 'vitest/config';
import base from './vitest.config.js';

// Starts the built API and worker, so build both before. CI runs it after the build.
export default mergeConfig(
  { ...base, test: { ...base.test, include: [] } },
  { test: { include: ['bench/*.rehearsal.ts'], disableConsoleIntercept: true, testTimeout: 10 * 60 * 1000, hookTimeout: 60 * 1000 } },
);
