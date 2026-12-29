import { Skeleton } from '@/components/affectui/skeleton';
import { Panel } from '@/components/kokonutui/ai-test-results';
import { MetricGroup } from '@/components/kokonutui/metric-card';

/** The rows of a list of reviews, before they load. */
export function ListSkeleton({ className }: { className?: string }) {
  return (
    <div className={className}>
      <Panel>
        <ul className="divide-y divide-zinc-100">
          {[176, 208, 152, 192].map((width) => (
            <li key={width} className="flex items-center gap-3 px-4 py-2.5 text-sm">
              <Skeleton width={20} height={20} radius="50%" />
              <span className="flex-1">
                <Skeleton line width={width} height={11} />
                <Skeleton line width={width + 64} height={9} />
              </span>
              <span className="max-sm:hidden">
                <Skeleton width={104} height={18} radius={9} />
              </span>
            </li>
          ))}
        </ul>
      </Panel>
    </div>
  );
}

/** A strip of numbers with a list below, before they load. */
export function CardsSkeleton() {
  return (
    <div className="flex flex-col gap-8">
      <MetricGroup className="grid-cols-2 xl:grid-cols-4">
        {[1, 2, 3, 4].map((id) => (
          <div key={id} className="flex h-32 flex-col gap-3 p-4">
            <Skeleton width={96} height={10} />
            <Skeleton width={72} height={22} />
            <Skeleton width="80%" height={9} />
          </div>
        ))}
      </MetricGroup>
      <ListSkeleton />
    </div>
  );
}

/** The head of a report, a finding, and the summary next to it. */
export function ReportSkeleton() {
  return (
    <>
      <Skeleton width={288} height={24} />
      <Skeleton width={352} height={12} className="mt-4" />
      <div className="mt-8 grid gap-x-8 gap-y-6 xl:grid-cols-[minmax(0,1fr)_17rem]">
        <Card />
        <Card />
      </div>
    </>
  );
}

function Card() {
  return (
    <Panel>
      <div className="flex h-96 flex-col gap-4 p-4">
        <Skeleton width={120} height={10} />
        <Skeleton width="60%" height={16} />
        <Skeleton width="90%" height={10} />
        <Skeleton width="75%" height={10} />
      </div>
    </Panel>
  );
}
