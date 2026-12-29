import type { Metadata } from 'next';
import { ReviewHistory } from '@/components/review-history';
import { readApiUrl } from '@/lib/api-url';

export const metadata: Metadata = { title: 'Reviews · Slopslap' };

interface Props {
  params: Promise<{ repositoryId: string }>;
  searchParams: Promise<{ after?: string | string[] }>;
}

export default async function RepositoryPage({ params, searchParams }: Props) {
  const [{ repositoryId }, { after }] = await Promise.all([params, searchParams]);
  const apiUrl = await readApiUrl();
  return (
    <ReviewHistory
      apiUrl={apiUrl}
      repositoryId={repositoryId}
      after={typeof after === 'string' ? after : undefined}
    />
  );
}
