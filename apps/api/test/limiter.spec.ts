import { expect, it } from 'vitest';
import { createLimiter } from '../../../packages/backend/src/github/limiter.js';

it('runs a limited number of tasks at once, and goes on after a failure', async () => {
  const limit = createLimiter(3);
  let running = 0;
  let most = 0;
  const task = (index: number) => async () => {
    most = Math.max(most, ++running);
    await new Promise((resolve) => setTimeout(resolve, 1));
    running--;
    if (index === 1) throw new Error('Failed.');
    return index;
  };
  const results = await Promise.allSettled(Array.from({ length: 10 }, (_, index) => limit(task(index))));

  expect(most).toBe(3);
  expect(results.map(({ status }) => status)).toEqual(results.map((_, index) => (index === 1 ? 'rejected' : 'fulfilled')));
  // Every place is free again.
  most = 0;
  await Promise.all([2, 3, 4, 5].map((index) => limit(task(index))));
  expect(most).toBe(3);
});
