'use client';

import { ArrowUpRight, Search } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { type FormEvent, useCallback, useState } from 'react';
import { AlertList } from '@/components/alert-list';
import { AuditList } from '@/components/audit-list';
import SmoothTab from '@/components/kokonutui/smooth-tab';
import { LoadStatus } from '@/components/load-status';
import { OperationsView, Section } from '@/components/operations-view';
import { Button } from '@/components/ui/button';
import { usePolled } from '@/hooks/use-polled';
import { fetchOperations } from '@/lib/operations';
import { AccessError } from '@/lib/request';

const PERIODS = [7, 30, 90];
const PARTS = [
  { id: 'performance', title: 'Performance' },
  { id: 'failures', title: 'Failures' },
  { id: 'usage', title: 'Usage' },
  { id: 'security', title: 'Security events' },
] as const;
const isActive = () => false;

export function OperationsPanel({ apiUrl }: { apiUrl: string }) {
  const [period, setPeriod] = useState(30);
  const [part, setPart] = useState<(typeof PARTS)[number]['id']>('performance');
  const load = useCallback(() => fetchOperations(apiUrl, period), [apiUrl, period]);
  const { data, error } = usePolled(load, isActive);
  const status = <LoadStatus apiUrl={apiUrl} subject="the numbers" isLoaded={data !== undefined} error={error} />;
  // Say nothing else to users who may not see this page.
  if (error instanceof AccessError) return status;
  return (
    <>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Operations</h1>
          <p className="mt-1 text-sm text-zinc-600">How Slopslap and its models perform, across all repositories.</p>
        </div>
        <PeriodSwitch value={period} onValueChange={setPeriod} />
      </div>
      {data && <AlertList apiUrl={apiUrl} alerts={data.alerts} />}
      <SmoothTab label="Part" items={[...PARTS]} value={part} onValueChange={(id) => setPart(id as typeof part)}>
        {status}
        {data && part === 'security' && <AuditList apiUrl={apiUrl} first={data.audit} />}
        {data && part !== 'security' && <OperationsView operations={data} part={part} />}
        {part === 'failures' && (
          <div className="mt-8">
            <Section title="Look closer" text="Follow one review through all of its steps, or see what waits in the queue.">
              <TraceSearch />
              <Button asChild variant="outline">
                <a href={`${apiUrl}/operations/queues`} target="_blank" rel="noreferrer">
                  Queue monitor <ArrowUpRight aria-hidden />
                </a>
              </Button>
            </Section>
          </div>
        )}
      </SmoothTab>
    </>
  );
}

function PeriodSwitch({ value, onValueChange }: { value: number; onValueChange: (days: number) => void }) {
  return (
    <div role="group" aria-label="Period" className="flex rounded-lg bg-zinc-200/60 p-1">
      {PERIODS.map((days) => (
        <button
          key={days}
          type="button"
          aria-pressed={days === value}
          onClick={() => onValueChange(days)}
          className="rounded-md px-2.5 py-1 text-[13px] font-medium text-zinc-600 outline-none transition-colors hover:text-zinc-900 focus-visible:ring-2 focus-visible:ring-zinc-400 aria-pressed:bg-white aria-pressed:text-zinc-900 aria-pressed:shadow-xs"
        >
          {days} days
        </button>
      ))}
    </div>
  );
}

/** Opens the trace of a review. */
export function TraceSearch() {
  const router = useRouter();
  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const id = String(new FormData(event.currentTarget).get('id')).trim();
    if (id) router.push(`/operations/reviews/${encodeURIComponent(id)}`);
  }
  return (
    <form role="search" onSubmit={handleSubmit} className="mb-3 flex max-w-xl gap-2">
      <label className="relative flex-1">
        <span className="sr-only">ID of a review or a request</span>
        <Search aria-hidden className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-zinc-500" />
        <input
          name="id"
          required
          autoComplete="off"
          placeholder="ID of a review or a request (X-Request-Id)"
          className="h-10 w-full rounded-xl border border-zinc-200 bg-white pr-3 pl-9 text-sm outline-none placeholder:text-zinc-500 focus-visible:ring-2 focus-visible:ring-zinc-400"
        />
      </label>
      <Button type="submit" className="h-10">
        Follow
      </Button>
    </form>
  );
}
