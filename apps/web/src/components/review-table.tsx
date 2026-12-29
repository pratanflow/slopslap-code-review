import { ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { Panel, Stat, StatusMark } from '@/components/kokonutui/ai-test-results';
import { CurrentBadge, Time, toneOf } from '@/components/review-status';
import { count, describeDuration, describeStatus, isActive, type ListedReview } from '@/lib/reports';

interface Props {
  /** Of all these reviews. Without it, each of them names its own. */
  repositoryId?: string;
  reviews: (ListedReview & { repositoryId?: string })[];
  /** Set if the reviews belong to several repositories. */
  nameOf?: (repositoryId: string) => string | undefined;
}

/** Lists reviews. A review without a report says so, because zeros would look like a clean result. */
export function ReviewTable({ repositoryId, reviews, nameOf }: Props) {
  return (
    <Panel>
      <ul className="divide-y divide-zinc-100">
        {reviews.map((review) => {
          const { id, pullRequest, headSha, isCurrent, createdAt } = review;
          const owner = repositoryId ?? review.repositoryId ?? '';
          const name = nameOf?.(owner);
          const duration = describeDuration(review);
          return (
            <li key={id}>
              <Link
                href={`/repositories/${owner}/reviews/${id}`}
                className="group flex items-start gap-3 px-4 py-2.5 text-sm outline-none transition-colors duration-150 hover:bg-zinc-50 focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:ring-inset"
              >
                <StatusMark tone={toneOf(review)} className="mt-0.5" />
                <span className="flex min-w-0 flex-1 flex-col gap-x-4 gap-y-2 sm:flex-row sm:items-center sm:justify-between">
                  <span className="min-w-0">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="font-medium break-words">{name ? `${name} #${pullRequest}` : `Pull request #${pullRequest}`}</span>
                      <code className="font-mono text-[12px] text-zinc-500">{headSha.slice(0, 7)}</code>
                      {isCurrent && <CurrentBadge />}
                    </span>
                    <span className="mt-0.5 block text-[13px] text-zinc-600">
                      {describeStatus(review)} · <Time value={createdAt} />
                      {duration && ` · took ${duration}`}
                    </span>
                  </span>
                  <Counts review={review} />
                </span>
                <ChevronRight
                  aria-hidden
                  className="mt-0.5 size-4 shrink-0 self-center text-zinc-400 transition-transform duration-150 group-hover:translate-x-0.5"
                />
              </Link>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

function Counts({ review }: { review: ListedReview }) {
  if (!review.counts) {
    return <span className="text-[13px] text-zinc-500">{isActive(review) ? 'No report yet' : 'No report'}</span>;
  }
  const { defects, unresolved, advisories, dismissed } = review.counts;
  // Only a complete review may look clean.
  const clean = review.status === 'completed' ? 'pass' : 'skip';
  return (
    <span className="flex flex-wrap gap-1.5">
      <Stat tone={defects > 0 ? 'fail' : clean}>{count(defects, 'confirmed defect')}</Stat>
      {unresolved > 0 && <Stat tone="warn">{count(unresolved, 'question')}</Stat>}
      {advisories > 0 && <Stat tone="skip">{count(advisories, 'advisory', 'advisories')}</Stat>}
      {dismissed > 0 && <Stat tone="skip">{dismissed} dismissed</Stat>}
    </span>
  );
}
