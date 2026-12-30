'use client';

import { useCallback, useMemo } from 'react';
import { LoadStatus } from '@/components/load-status';
import { ReportView } from '@/components/report-view';
import { ReportSkeleton } from '@/components/skeletons';
import { usePolled } from '@/hooks/use-polled';
import { fetchReview, isChanging } from '@/lib/reports';

interface Props {
  apiUrl: string;
  repositoryId: string;
  reviewId: string;
}

/** Shows one review, and its report as soon as there is one. */
export function ReviewReport({ apiUrl, repositoryId, reviewId }: Props) {
  const load = useCallback(() => fetchReview(apiUrl, repositoryId, reviewId), [apiUrl, repositoryId, reviewId]);
  const { data, error, refresh } = usePolled(load, isChanging);
  const canWrite = data !== undefined && data.repository.permission !== 'read';
  const target = useMemo(() => ({ apiUrl, repositoryId, onChanged: refresh }), [apiUrl, repositoryId, refresh]);
  return (
    <>
      <LoadStatus
        apiUrl={apiUrl}
        subject="the report"
        isLoaded={data !== undefined}
        error={error}
        skeleton={<ReportSkeleton />}
      />
      {data && <ReportView apiUrl={apiUrl} repositoryId={repositoryId} review={data} target={canWrite ? target : undefined} />}
    </>
  );
}
