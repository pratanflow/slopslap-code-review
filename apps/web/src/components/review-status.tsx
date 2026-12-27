import { Ban, Check, CircleX, Clock, LoaderCircle, TriangleAlert } from 'lucide-react';
import { describeStatus, type ReviewStatus } from '@/lib/reports';
import { cn } from '@/lib/utils';

const LOOKS = {
  queued: { icon: Clock, className: 'bg-neutral-100 text-neutral-700' },
  running: { icon: LoaderCircle, className: 'bg-blue-50 text-blue-800' },
  completed: { icon: Check, className: 'bg-green-50 text-green-800' },
  partial: { icon: TriangleAlert, className: 'bg-amber-50 text-amber-900' },
  failed: { icon: CircleX, className: 'bg-red-50 text-red-800' },
  cancelled: { icon: Ban, className: 'bg-neutral-100 text-neutral-700' },
} satisfies Record<ReviewStatus, object>;

export function StatusBadge({ status, isPublishing }: { status: ReviewStatus; isPublishing: boolean }) {
  const { icon: Icon, className } = LOOKS[isPublishing ? 'running' : status];
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium', className)}>
      <Icon
        aria-hidden
        className={cn('size-3.5', (status === 'running' || isPublishing) && 'motion-safe:animate-spin')}
      />
      {describeStatus({ status, isPublishing })}
    </span>
  );
}

/** Marks the report that describes its pull request as it is now. */
export function CurrentBadge() {
  return <span className="rounded-md border px-2 py-0.5 text-xs font-medium">Current</span>;
}

export function Time({ value }: { value: string }) {
  return (
    <time dateTime={value}>
      {new Date(value).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' })}
    </time>
  );
}
