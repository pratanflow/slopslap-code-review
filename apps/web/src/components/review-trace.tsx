'use client';

import { SearchX } from 'lucide-react';
import { useCallback } from 'react';
import AIAgentLanes, { type LaneStep } from '@/components/kokonutui/ai-agent-lanes';
import { Panel, StatusMark } from '@/components/kokonutui/ai-test-results';
import StackedEmptyState from '@/components/kokonutui/stacked-empty-state';
import { LoadStatus } from '@/components/load-status';
import { Time, toneOf } from '@/components/review-status';
import { usePolled } from '@/hooks/use-polled';
import { CATEGORIES, describeStepMs, fetchTraces, OPERATIONS, type Trace, type TraceStep } from '@/lib/operations';
import { count, describeDuration, describeMs, describeStatus, isActive } from '@/lib/reports';

const hasActiveReview = (traces: Trace[]) => traces.some(isActive);
const TONES = { succeeded: 'pass', failed: 'fail', cancelled: 'skip' } as const;

/** Follows one review, or every review that a request led to. */
export function ReviewTrace({ apiUrl, id }: { apiUrl: string; id: string }) {
  const load = useCallback(() => fetchTraces(apiUrl, id), [apiUrl, id]);
  const { data, error } = usePolled(load, hasActiveReview);
  return (
    <>
      <LoadStatus apiUrl={apiUrl} subject="the trace" isLoaded={data !== undefined} error={error} />
      {data?.length === 0 && (
        <StackedEmptyState
          className="py-20"
          icon={SearchX}
          title="Nothing found"
          description="No review has this ID, and no request with this ID led to a review."
        />
      )}
      <div className="flex flex-col gap-12">{data?.map((trace) => <TraceView key={trace.id} trace={trace} />)}</div>
    </>
  );
}

export function TraceView({ trace }: { trace: Trace }) {
  const duration = describeDuration(trace);
  const look = { status: trace.status, isPublishing: false };
  const attempts = [...new Set(trace.steps.map(({ attempt }) => attempt))].sort((a, b) => a - b);
  return (
    <section className="flex flex-col gap-4">
      <div>
        <h1 className="flex items-center gap-2.5 text-3xl font-semibold tracking-tight">
          <StatusMark tone={toneOf(look)} className="size-6" /> {describeStatus(look)}
        </h1>
        <p className="mt-1 text-zinc-600">
          Requested <Time value={trace.createdAt} /> · {count(trace.attempts, 'attempt')}
          {duration && ` · took ${duration}`}
        </p>
        <dl className="mt-3 grid gap-x-3 gap-y-1 text-[13px] text-zinc-600 sm:grid-cols-[auto_1fr]">
          <dt>Review</dt>
          <dd className="font-mono break-all text-zinc-900">{trace.id}</dd>
          <dt>Request</dt>
          <dd className="font-mono break-all text-zinc-900">{trace.requestId ?? 'Unknown'}</dd>
        </dl>
      </div>
      {trace.steps.length === 0 && (
        <Panel className="p-5 text-sm text-zinc-600">
          {isActive(trace) ? 'No step has ended yet.' : 'The steps of this review are not recorded, or have expired.'}
        </Panel>
      )}
      {attempts.map((attempt) => (
        <AIAgentLanes
          key={attempt}
          title={attempt === 0 ? 'Before the review' : `Attempt ${attempt}`}
          // The sum comes after its parts. The others keep their order.
          steps={trace.steps
            .filter((step) => step.attempt === attempt)
            .toSorted((a, b) => Number(a.operation === 'attempt') - Number(b.operation === 'attempt'))
            .map(present)}
        />
      ))}
    </section>
  );
}

function present({ operation, outcome, category, startedAt, finishedAt }: TraceStep): LaneStep {
  const [start, end] = [Date.parse(startedAt), Date.parse(finishedAt)];
  return {
    label: OPERATIONS[operation],
    tone: TONES[outcome],
    start,
    end,
    duration: describeStepMs(end - start) ?? describeMs(end - start),
    note: category ? CATEGORIES[category] : undefined,
  };
}
