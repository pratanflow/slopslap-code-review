import { describe, expect, it } from 'vitest';
import { isRecoveryOver } from '../src/access/recovery-window.js';

const disconnectedAt = new Date('2026-01-01T00:00:00.000Z');

describe('FR-REPO-004: recovery window', () => {
  it.each([
    ['at the moment of disconnection', '2026-01-01T00:00:00.000Z', false],
    ['at hour 719', '2026-01-30T23:00:00.000Z', false],
    ['one millisecond before hour 720', '2026-01-30T23:59:59.999Z', false],
    ['at hour 720', '2026-01-31T00:00:00.000Z', true],
    ['after hour 720', '2026-02-15T00:00:00.000Z', true],
  ])('%s', (_name, now, expected) => {
    expect(isRecoveryOver(disconnectedAt, new Date(now))).toBe(expected);
  });
});
