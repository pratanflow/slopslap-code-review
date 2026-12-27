'use client';

import Link from 'next/link';
import { useCallback, useState } from 'react';
import { LoadStatus } from '@/components/load-status';
import { ReviewRequest } from '@/components/review-request';
import { ReviewTable } from '@/components/review-table';
import { Button } from '@/components/ui/button';
import { usePolled } from '@/hooks/use-polled';
import { fetchReviews, isActive, type ReviewHistory as History } from '@/lib/reports';

interface Props {
  apiUrl: string;
  repositoryId: string;
  /** Show the reviews that are older than this one. */
  after?: string;
}

const hasActiveReview = ({ reviews }: History) => reviews.some(isActive);

/** Shows the reviews of one repository, and lets users with write access request another. */
export function ReviewHistory({ apiUrl, repositoryId, after }: Props) {
  const load = useCallback(() => fetchReviews(apiUrl, repositoryId, after), [apiUrl, repositoryId, after]);
  const { data, error, refresh } = usePolled(load, hasActiveReview);
  const [isRequesting, setIsRequesting] = useState(false);
  const canRequest = data !== undefined && data.repository.permission !== 'read';
  const last = data?.reviews.at(-1);

  return (
    <>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold">Reviews</h1>
          {data && (
            <p className="mt-1 break-words text-neutral-600">
              {data.repository.owner}/{data.repository.name}
            </p>
          )}
        </div>
        {canRequest && !isRequesting && <Button onClick={() => setIsRequesting(true)}>Request review</Button>}
      </div>
      {canRequest && isRequesting && (
        <div className="mt-6 rounded-lg border p-4">
          <ReviewRequest
            apiUrl={apiUrl}
            repositoryId={repositoryId}
            onRequested={refresh}
            onClose={() => setIsRequesting(false)}
          />
        </div>
      )}
      <LoadStatus apiUrl={apiUrl} subject="the reviews" isLoaded={data !== undefined} error={error} />
      {data && (
        <div className="mt-6">
          {data.reviews.length > 0 ? (
            <ReviewTable repositoryId={repositoryId} reviews={data.reviews} />
          ) : (
            <p className="rounded-lg border border-dashed p-8 text-center text-neutral-600">
              {after === undefined
                ? 'There are no reviews yet. Slopslap reviews a pull request when it is opened or gets new commits.'
                : 'There are no older reviews.'}
            </p>
          )}
          <nav aria-label="Pages" className="mt-4 flex gap-2">
            {after !== undefined && (
              <Button asChild variant="outline">
                <Link href={`/repositories/${repositoryId}`}>Newest reviews</Link>
              </Button>
            )}
            {data.hasMore && last && (
              <Button asChild variant="outline">
                <Link href={`/repositories/${repositoryId}?after=${last.id}`}>Older reviews</Link>
              </Button>
            )}
          </nav>
        </div>
      )}
    </>
  );
}
