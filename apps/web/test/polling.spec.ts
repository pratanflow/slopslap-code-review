import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ACTIVE_INTERVAL_MS, IDLE_INTERVAL_MS, poll, RETRY_INTERVAL_MS, STALLED_AFTER_MS } from '../src/lib/polling.js';
import { AccessError } from '../src/lib/request.js';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

function start(load: () => Promise<string>) {
  const mock = vi.fn(load);
  const onData = vi.fn();
  const onError = vi.fn();
  return { load: mock, onData, onError, ...poll({ load: mock, isActive: (data) => data === 'running', onData, onError }) };
}

describe('NFR-PERF-005: keep the status fresh', () => {
  it('loads at once, and often while a review is active', async () => {
    const { load, onData } = start(async () => 'running');
    await wait(0);
    expect(onData).toHaveBeenCalledWith('running');

    await wait(ACTIVE_INTERVAL_MS * 3);
    expect(load).toHaveBeenCalledTimes(4);
    expect(ACTIVE_INTERVAL_MS).toBeLessThan(5000);
  });

  it('asks rarely when nothing is active', async () => {
    const { load } = start(async () => 'completed');
    await wait(IDLE_INTERVAL_MS - 1);
    expect(load).toHaveBeenCalledTimes(1);
    await wait(1);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('can ask even less often', async () => {
    const load = vi.fn(async () => 'completed');
    poll({ load, isActive: () => false, onData: vi.fn(), onError: vi.fn(), idleMs: IDLE_INTERVAL_MS * 5 });
    await wait(IDLE_INTERVAL_MS * 5 - 1);
    expect(load).toHaveBeenCalledTimes(1);
    await wait(1);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('asks rarely when a review has not moved for long', async () => {
    const { load } = start(async () => 'running');
    await wait(STALLED_AFTER_MS + ACTIVE_INTERVAL_MS);
    load.mockClear();
    await wait(IDLE_INTERVAL_MS);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('tries again after a failure', async () => {
    const { load, onError, onData } = start(async () => 'completed');
    load.mockRejectedValueOnce(new Error('offline'));
    await wait(IDLE_INTERVAL_MS);
    expect(onError).toHaveBeenCalledTimes(1);
    await wait(RETRY_INTERVAL_MS);
    expect(onData).toHaveBeenCalledTimes(2);
  });

  it('stops when access ends', async () => {
    const { load, onError, refresh, setPaused } = start(async () => {
      throw new AccessError('No access.');
    });
    await wait(IDLE_INTERVAL_MS * 3);
    refresh();
    setPaused(true);
    setPaused(false);
    await wait(IDLE_INTERVAL_MS);
    expect(load).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('pauses while the page is hidden, and refreshes when it is visible again', async () => {
    const { load, setPaused } = start(async () => 'running');
    await wait(0);
    setPaused(true);
    await wait(IDLE_INTERVAL_MS);
    expect(load).toHaveBeenCalledTimes(1);
    setPaused(false);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('ignores an answer that is older than the last refresh', async () => {
    let answerFirst = (_: string) => {};
    const { load, onData, refresh } = start(async () => 'completed');
    await wait(0);
    onData.mockClear();
    load.mockImplementationOnce(() => new Promise((resolve) => (answerFirst = resolve)));
    refresh();
    refresh();
    await wait(0);
    answerFirst('running');
    await wait(0);
    expect(onData.mock.calls).toEqual([['completed']]);
  });

  it('shows nothing after it was stopped', async () => {
    const { load, onData, stop } = start(async () => 'running');
    stop();
    await wait(IDLE_INTERVAL_MS);
    expect(load).toHaveBeenCalledTimes(1);
    expect(onData).not.toHaveBeenCalled();
  });
});
