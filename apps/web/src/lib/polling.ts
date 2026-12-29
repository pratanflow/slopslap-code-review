import { AccessError } from './request';

/** Shows a change within 5 seconds, including the time for the request (NFR-PERF-005). */
export const ACTIVE_INTERVAL_MS = 3500;
// Every refresh makes Slopslap ask GitHub about the user's access several times, and GitHub limits those requests.
export const IDLE_INTERVAL_MS = 60_000;
export const RETRY_INTERVAL_MS = 15_000;
/** Something that has not changed for this long probably waits for GitHub or for a worker. */
export const STALLED_AFTER_MS = 15 * 60_000;

export interface PollOptions<T> {
  load: () => Promise<T>;
  /** Whether the data describes work in progress. */
  isActive: (data: T) => boolean;
  onData: (data: T) => void;
  onError: (cause: unknown) => void;
  /** How long to wait when nothing is in progress. */
  idleMs?: number | ((data: T) => number);
}

/** Load now and keep the data fresh. It stops when access ends, and pauses while the page is hidden. */
export function poll<T>({ load, isActive, onData, onError, idleMs = IDLE_INTERVAL_MS }: PollOptions<T>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Increases with every refresh, so a late answer to an earlier one is ignored. */
  let latest = 0;
  let isStopped = false;
  let isPaused = false;
  let last: string | undefined;
  let changedAt = 0;

  async function refresh(): Promise<void> {
    clearTimeout(timer);
    if (isStopped) return;
    const current = ++latest;
    let delay = RETRY_INTERVAL_MS;
    try {
      const data = await load();
      if (current !== latest) return;
      const text = JSON.stringify(data);
      if (text !== last) [last, changedAt] = [text, Date.now()];
      const isMoving = isActive(data) && Date.now() - changedAt < STALLED_AFTER_MS;
      delay = isMoving ? ACTIVE_INTERVAL_MS : typeof idleMs === 'function' ? idleMs(data) : idleMs;
      onData(data);
    } catch (cause) {
      if (current !== latest) return;
      if (cause instanceof AccessError) isStopped = true;
      onError(cause);
    }
    if (!isStopped && !isPaused) timer = setTimeout(() => void refresh(), delay);
  }

  void refresh();
  return {
    refresh: () => void refresh(),
    /** Pause without losing the answer to a request that has started. */
    setPaused(paused: boolean) {
      if (paused === isPaused) return;
      isPaused = paused;
      clearTimeout(timer);
      if (!paused) void refresh();
    },
    stop() {
      isStopped = true;
      latest++;
      clearTimeout(timer);
    },
  };
}
