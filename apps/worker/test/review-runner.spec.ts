import type { PrismaService, Review } from '@slopslap/backend';
import { beforeEach, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config/config.js';
import type { ReviewInput } from '../src/context/review-input.js';
import { InferenceClient, TransientInferenceError } from '../src/inference/inference-client.js';
import { carryDismissals } from '../src/reviews/carry-dismissals.js';
import { joinDuplicates, reviewChange } from '../src/reviews/review-change.js';
import { ReviewCheckpoints } from '../src/reviews/review-checkpoints.js';
import { ReviewRunner, TransientReviewError } from '../src/reviews/review-runner.js';

vi.mock('../src/reviews/review-change.js');
vi.mock('../src/reviews/carry-dismissals.js');

const partial = { status: 'partial' as const, filesTotal: 2, filesReviewed: 1, gaps: [] };
const input = {} as ReviewInput;
const { signal } = new AbortController();
const run = (attempts: number, recoversId: string | null = null, trigger: Review['trigger'] = null) =>
  new ReviewRunner(loadConfig(process.env), {} as PrismaService).run({ id: 'r1', attempts, recoversId, trigger } as Review, input, signal);

beforeEach(() => {
  vi.spyOn(ReviewCheckpoints.prototype, 'measure').mockResolvedValue(partial);
  vi.mocked(reviewChange).mockResolvedValue([]);
  vi.mocked(carryDismissals).mockReset().mockResolvedValue([]);
  vi.mocked(joinDuplicates).mockReset().mockResolvedValue([]);
});

it('uses the configured model', async () => {
  expect(await run(1)).toBe(partial);
  expect(reviewChange).toHaveBeenLastCalledWith(
    input,
    'lab/model',
    expect.any(InferenceClient),
    expect.any(ReviewCheckpoints),
    signal,
    null,
  );
});

it('ADR 0029: takes over unchanged results, but not for a person who asks for a review', async () => {
  const reuse = vi.spyOn(ReviewCheckpoints.prototype, 'reuseUnchanged').mockResolvedValue();
  await run(1);
  await run(1, null, 'manual');
  expect(reuse).not.toHaveBeenCalled();

  await run(1, null, 'event');
  expect(reuse).toHaveBeenCalledExactlyOnceWith(input);
});

it('NFR-REL-002: takes over the finished work of the review that it recovers', async () => {
  const reuse = vi.spyOn(ReviewCheckpoints.prototype, 'reuse').mockResolvedValue();
  await run(1);
  expect(reuse).not.toHaveBeenCalled();

  await run(1, 'r0');
  expect(reuse).toHaveBeenCalledExactlyOnceWith('r0', input);
  expect(reuse.mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(reviewChange).mock.invocationCallOrder.at(-1)!);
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

it('FR-FEEDBACK-002: compares with dismissed findings once the review is finished', async () => {
  vi.mocked(reviewChange).mockResolvedValue([new TransientInferenceError('Timeout')]);
  await expect(run(1)).rejects.toBeInstanceOf(TransientReviewError);
  expect(carryDismissals).not.toHaveBeenCalled();

  vi.mocked(reviewChange).mockResolvedValue([]);
  vi.mocked(carryDismissals).mockResolvedValue([new TransientInferenceError('Busy', 5000)]);
  await expect(run(1)).rejects.toMatchObject({ retryAfterMs: 5000 });
  expect(await run(3)).toBe(partial);
});

it('FR-VERIFY-001: looks for repeated findings after the dismissals are known, and shows them all if that fails', async () => {
  vi.mocked(joinDuplicates).mockResolvedValue([new TransientInferenceError('Busy', 5000)]);
  await expect(run(1)).rejects.toMatchObject({ retryAfterMs: 5000 });
  expect(vi.mocked(joinDuplicates).mock.invocationCallOrder[0]).toBeGreaterThan(
    vi.mocked(carryDismissals).mock.invocationCallOrder[0]!,
  );
  expect(await run(3)).toBe(partial);
});
