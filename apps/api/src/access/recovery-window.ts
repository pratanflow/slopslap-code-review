const HOUR_MS = 60 * 60 * 1000;

/** Disconnected data can be recovered for 30 days, counted as 720 hours (FR-REPO-004). */
export const RECOVERY_WINDOW_MS = 720 * HOUR_MS;

/** Report whether the time to recover a disconnected repository's data has run out. */
export function isRecoveryOver(disconnectedAt: Date, now: Date): boolean {
  const elapsed = now.getTime() - disconnectedAt.getTime();
  return elapsed >= RECOVERY_WINDOW_MS;
}
