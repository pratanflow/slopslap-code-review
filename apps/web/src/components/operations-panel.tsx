'use client';

import { ArrowUpRight, Search } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useCallback, useState } from 'react';
import { AlertList } from '@/components/alert-list';
import { AuditList } from '@/components/audit-list';
import SmoothTab from '@/components/kokonutui/smooth-tab';
import { LoadStatus } from '@/components/load-status';
import { OperationsView } from '@/components/operations-view';
import { Button } from '@/components/ui/button';
import { usePolled } from '@/hooks/use-polled';
import { fetchOperations } from '@/lib/operations';
import { AccessError } from '@/lib/request';

const PERIODS = [7, 30, 90].map((days) => ({ id: String(days), title: `${days} days` }));
const isActive = () => false;

export function OperationsPanel({ apiUrl }: { apiUrl: string }) {
  const [period, setPeriod] = useState('30');
  const load = useCallback(() => fetchOperations(apiUrl, Number(period)), [apiUrl, period]);
  const { data, error } = usePolled(load, isActive);
  const status = <LoadStatus apiUrl={apiUrl} subject="the numbers" isLoaded={data !== undefined} error={error} />;
  // Say nothing else to users who may not see this page.
  if (error instanceof AccessError) return status;
  return (
    <>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Operations</h1>
          <p className="mt-1 text-zinc-600">How Slopslap and its models perform, across all repositories.</p>
        </div>
        <div className="flex gap-2">
          <Button asChild variant="outline">
            <Link href="/operations/ai">AI settings</Link>
          </Button>
          <Button asChild variant="outline">
            <a href={`${apiUrl}/operations/queues`} target="_blank" rel="noreferrer">
              Queue monitor <ArrowUpRight aria-hidden />
            </a>
          </Button>
        </div>
      </div>
      <TraceSearch />
      {data && <AlertList apiUrl={apiUrl} alerts={data.alerts} />}
      <SmoothTab label="Period" items={PERIODS} value={period} onValueChange={setPeriod}>
        {status}
        {data && <OperationsView operations={data} />}
      </SmoothTab>
      {data && <AuditList apiUrl={apiUrl} first={data.audit} />}
    </>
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
    <form role="search" onSubmit={handleSubmit} className="mb-6 flex gap-2">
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
