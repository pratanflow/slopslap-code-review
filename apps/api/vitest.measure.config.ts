import { mergeConfig } from 'vitest/config';
import base from './vitest.config.js';

// Measures response times, which depend on the computer. Never part of the routine tests or CI.
export default mergeConfig(
  { ...base, test: { ...base.test, include: [] } },
  { test: { include: ['bench/*.measure.ts'], disableConsoleIntercept: true, testTimeout: 30 * 60 * 1000, hookTimeout: 5 * 60 * 1000 } },
);
