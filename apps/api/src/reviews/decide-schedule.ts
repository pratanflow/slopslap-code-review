import type { CurrentPullRequest } from '@slopslap/backend';

/** How long to wait for more pushes before requesting a review (FR-PR-002). */
export const PUSH_DELAY_MS = 60 * 1000;

export type ScheduleDecision =
  | { action: 'keep' }
  | { action: 'cancel' }
  | { action: 'schedule'; headSha: string; dueAt: Date };

/**
 * Decide what a pull request event changes.
 * scheduledSha is the last revision that was scheduled, even if its review has already run.
 */
export function decideSchedule(
  scheduledSha: string | null,
  current: Pick<CurrentPullRequest, 'headSha' | 'isEligible'>,
  trigger: 'ready' | 'push',
  now: Date,
): ScheduleDecision {
  if (!current.isEligible) return { action: 'cancel' };
  // A duplicate or late event reports nothing new, so it must not move the deadline.
  if (current.headSha === scheduledSha) return { action: 'keep' };

  const delay = trigger === 'push' ? PUSH_DELAY_MS : 0;
  return { action: 'schedule', headSha: current.headSha, dueAt: new Date(now.getTime() + delay) };
}
