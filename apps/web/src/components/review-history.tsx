'use client';

import { GitPullRequest, Plus, Settings } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useState } from 'react';
import { Panel, Ticks } from '@/components/kokonutui/ai-test-results';
import SmoothTab from '@/components/kokonutui/smooth-tab';
import StackedEmptyState from '@/components/kokonutui/stacked-empty-state';
import { LoadStatus } from '@/components/load-status';
import { ReviewRequest } from '@/components/review-request';
import { toneOf } from '@/components/review-status';
import { ReviewTable } from '@/components/review-table';
import { Button } from '@/components/ui/button';
import { usePolled } from '@/hooks/use-polled';
import {
  fetchReviews,
  type HistoryFilter,
  isActive,
  matchesFilter,
  type ReviewHistory as History,
} from '@/lib/reports';

interface Props {
  apiUrl: string;
  repositoryId: string;
  /** Show the reviews that are older than this one. */
  after?: string;
}

const FILTERS: { id: HistoryFilter; title: string }[] = [
  { id: 'all', title: 'All' },
  { id: 'active', title: 'In progress' },
  { id: 'defects', title: 'With defects' },
  { id: 'unfinished', title: 'Failed or incomplete' },
];

const hasActiveReview = ({ reviews }: History) => reviews.some(isActive);

/** Shows the reviews of one repository, and lets users with write access request another. */
export function ReviewHistory({ apiUrl, repositoryId, after }: Props) {
  const load = useCallback(() => fetchReviews(apiUrl, repositoryId, after), [apiUrl, repositoryId, after]);
  const { data, error, refresh } = usePolled(load, hasActiveReview);
  const [isRequesting, setIsRequesting] = useState(false);
  const canRequest = data !== undefined && data.repository.permission !== 'read';
  const requestButton = canRequest && !isRequesting && (
    <Button onClick={() => setIsRequesting(true)}>
      <Plus aria-hidden /> Request review
    </Button>
  );

  return (
    <>
      <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-3xl font-semibold tracking-tight">Reviews</h1>
          {data && (
            <p className="mt-1 break-words text-zinc-600">
              {data.repository.owner}/{data.repository.name}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {data?.repository.permission === 'admin' && (
            <Button asChild variant="outline">
              <Link href={`/repositories/${repositoryId}/settings`}>
                <Settings aria-hidden /> Settings
              </Link>
            </Button>
          )}
          {data && data.reviews.length > 0 && requestButton}
        </div>
      </div>
      {canRequest && isRequesting && (
        <div className="mt-6">
          {/* The list of the search box must be able to leave the card. */}
          <Panel className="overflow-visible p-4">
            <ReviewRequest
              apiUrl={apiUrl}
              repositoryId={repositoryId}
              onRequested={refresh}
              onClose={() => setIsRequesting(false)}
            />
          </Panel>
        </div>
      )}
      <LoadStatus apiUrl={apiUrl} subject="the reviews" isLoaded={data !== undefined} error={error} />
      {data?.reviews.length === 0 && !isRequesting && (
        <StackedEmptyState
          className="py-20"
          icon={GitPullRequest}
          title={after === undefined ? 'No reviews yet' : 'No older reviews'}
          description={
            after === undefined && 'Slopslap reviews a pull request when it is opened or gets new commits.'
          }
          actions={requestButton}
        />
      )}
      {data && data.reviews.length > 0 && <Reviews repositoryId={repositoryId} history={data} isFirst={after === undefined} />}
    </>
  );
}

function Reviews({ repositoryId, history, isFirst }: { repositoryId: string; history: History; isFirst: boolean }) {
  const [filter, setFilter] = useState<HistoryFilter>('all');
  const { reviews, hasMore } = history;
  const shown = reviews.filter((review) => matchesFilter(review, filter));
  const last = reviews.at(-1);
  return (
    <div className="mt-8 flex flex-col gap-5">
      {/* Oldest first, like a timeline. */}
      <Ticks tones={reviews.map(toneOf).reverse()} />
      <SmoothTab
        label="Filter the reviews"
        items={FILTERS.map(({ id, title }) => ({
          id,
          title,
          count: reviews.filter((review) => matchesFilter(review, id)).length,
        }))}
        value={filter}
        onValueChange={(id) => setFilter(id as HistoryFilter)}
      >
        {shown.length > 0 ? (
          <ReviewTable repositoryId={repositoryId} reviews={shown} />
        ) : (
          <p className="py-12 text-center text-sm text-zinc-600">No review on this page matches.</p>
        )}
      </SmoothTab>
      {(!isFirst || hasMore) && (
        <nav aria-label="Pages" className="flex gap-2">
          {!isFirst && (
            <Button asChild variant="outline">
              <Link href={`/repositories/${repositoryId}`}>Newest reviews</Link>
            </Button>
          )}
          {hasMore && last && (
            <Button asChild variant="outline">
              <Link href={`/repositories/${repositoryId}?after=${last.id}`}>Older reviews</Link>
            </Button>
          )}
        </nav>
      )}
    </div>
  );
}
