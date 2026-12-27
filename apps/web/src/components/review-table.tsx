import Link from 'next/link';
import { CurrentBadge, StatusBadge, Time } from '@/components/review-status';
import { count, describeDuration, isActive, type ListedReview } from '@/lib/reports';

/** Lists reviews. A review without a report says so, because zeros would look like a clean result. */
export function ReviewTable({ repositoryId, reviews }: { repositoryId: string; reviews: ListedReview[] }) {
  return (
    <ul className="divide-y rounded-lg border">
      {reviews.map((review) => {
        const { id, pullRequest, headSha, isCurrent, createdAt } = review;
        const duration = describeDuration(review);
        return (
          <li key={id} className="relative flex flex-col gap-1.5 p-4 hover:bg-neutral-50">
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href={`/repositories/${repositoryId}/reviews/${id}`}
                // The link covers the whole row.
                className="font-medium outline-none after:absolute after:inset-0 focus-visible:after:ring-3 focus-visible:after:ring-ring"
              >
                Pull request #{pullRequest} <span className="font-normal text-neutral-600">at </span>
                <code className="text-sm font-normal">{headSha.slice(0, 7)}</code>
              </Link>
              <StatusBadge {...review} />
              {isCurrent && <CurrentBadge />}
            </div>
            <p className="text-sm">{describeCounts(review)}</p>
            <p className="text-sm text-neutral-600">
              <Time value={createdAt} />
              {duration && ` · took ${duration}`}
            </p>
          </li>
        );
      })}
    </ul>
  );
}

function describeCounts(review: ListedReview): string {
  if (review.counts) {
    const { defects, advisories, unresolved } = review.counts;
    return [
      count(defects, 'confirmed defect'),
      count(unresolved, 'open question'),
      count(advisories, 'advisory', 'advisories'),
    ].join(' · ');
  }
  return isActive(review) ? 'No report yet' : 'No report';
}
