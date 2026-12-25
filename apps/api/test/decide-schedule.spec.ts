import { describe, expect, it } from 'vitest';
import { decideSchedule, type ScheduleDecision } from '../src/reviews/decide-schedule.js';

const at = (second: number) => new Date(Date.UTC(2026, 0, 1) + second * 1000);
const ready = (headSha: string) => ({ headSha, isEligible: true });
const draft = (headSha: string) => ({ headSha, isEligible: false });

describe('FR-PR-001: a pull request becomes ready', () => {
  it('schedules a review without a delay', () => {
    expect(decideSchedule(null, ready('a'), 'ready', at(0))).toEqual({
      action: 'schedule',
      headSha: 'a',
      dueAt: at(0),
    });
  });

  it('does not schedule a draft', () => {
    expect(decideSchedule(null, draft('a'), 'push', at(0))).toEqual({ action: 'cancel' });
  });

  it('ignores a repeated opening event, even after the review ran', () => {
    expect(decideSchedule('a', ready('a'), 'ready', at(3600))).toEqual({ action: 'keep' });
  });
});

describe('FR-PR-002: combine pushes', () => {
  it('schedules only the last push, 60 seconds after it, despite a duplicate', () => {
    const pushes: [number, string][] = [[0, 'a'], [20, 'b'], [55, 'c'], [90, 'c']];
    let scheduled: Extract<ScheduleDecision, { action: 'schedule' }> | undefined;
    for (const [second, sha] of pushes) {
      const decision = decideSchedule(scheduled?.headSha ?? null, ready(sha), 'push', at(second));
      if (decision.action === 'schedule') scheduled = decision;
    }

    expect(scheduled).toEqual({ action: 'schedule', headSha: 'c', dueAt: at(115) });
  });
});
