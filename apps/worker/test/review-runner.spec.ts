import type { PrismaService, Review } from '@slopslap/backend';
import { beforeEach, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config/config.js';
import type { ReviewInput } from '../src/context/review-input.js';
import { InferenceClient, TransientInferenceError } from '../src/inference/inference-client.js';
import { reviewChange } from '../src/reviews/review-change.js';
import { ReviewCheckpoints } from '../src/reviews/review-checkpoints.js';
import { ReviewRunner, TransientReviewError } from '../src/reviews/review-runner.js';

vi.mock('../src/reviews/review-change.js');

const partial = { status: 'partial' as const, filesTotal: 2, filesReviewed: 1, gaps: [] };
const input = {} as ReviewInput;
const { signal } = new AbortController();
const run = (attempts: number) =>
  new ReviewRunner(loadConfig(process.env), {} as PrismaService).run({ id: 'r1', attempts } as Review, input, signal);

beforeEach(() => {
  vi.spyOn(ReviewCheckpoints.prototype, 'measure').mockResolvedValue(partial);
  vi.mocked(reviewChange).mockResolvedValue([]);
});

it('uses the configured model', async () => {
  expect(await run(1)).toBe(partial);
  expect(reviewChange).toHaveBeenLastCalledWith(
    input,
    'lab/model',
    expect.any(InferenceClient),
    expect.any(ReviewCheckpoints),
    signal,
  );
});

it('NFR-REL-006: tries again after the longest delay, but keeps the partial result of the last attempt', async () => {
  const failures = [new TransientInferenceError('Busy', 5000), new TransientInferenceError('Timeout')];
  vi.mocked(reviewChange).mockResolvedValue(failures);

  for (const attempts of [1, 2]) {
    const error = await run(attempts).then(() => undefined, (cause: unknown) => cause);
    expect(error).toBeInstanceOf(TransientReviewError);
    expect(error).toMatchObject({ retryAfterMs: 5000 });
  }
  expect(await run(3)).toBe(partial);
});
