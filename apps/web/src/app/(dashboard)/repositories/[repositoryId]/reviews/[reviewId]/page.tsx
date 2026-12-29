import type { Metadata } from 'next';
import { connection } from 'next/server';
import { ReviewReport } from '@/components/review-report';
import { readApiUrl } from '@/lib/api-url';

export const metadata: Metadata = { title: 'Report · Slopslap' };

interface Props {
  params: Promise<{ repositoryId: string; reviewId: string }>;
}

export default async function ReviewPage({ params }: Props) {
  await connection();
  const { repositoryId, reviewId } = await params;
  const apiUrl = await readApiUrl();
  return <ReviewReport apiUrl={apiUrl} repositoryId={repositoryId} reviewId={reviewId} />;
}
