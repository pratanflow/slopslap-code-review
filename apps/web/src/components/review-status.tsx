import type { Tone } from '@/components/kokonutui/ai-test-results';
import type { ReviewStatus } from '@/lib/reports';

const TONES: Record<ReviewStatus, Tone> = {
  queued: 'waiting',
  running: 'running',
  completed: 'pass',
  partial: 'warn',
  failed: 'fail',
  cancelled: 'skip',
};

/** The look of a status. A result that waits for GitHub looks like a running review. */
export function toneOf({ status, isPublishing }: { status: ReviewStatus; isPublishing: boolean }): Tone {
  return isPublishing ? 'running' : TONES[status];
}

/** Marks the report that describes its pull request as it is now. */
export function CurrentBadge() {
  return (
    <span className="rounded-full border border-zinc-300 px-1.5 text-[11px] leading-[1.125rem] font-medium text-zinc-600">Current</span>
  );
}

export function Time({ value }: { value: string }) {
  return (
    <time dateTime={value}>{new Date(value).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' })}</time>
  );
}
