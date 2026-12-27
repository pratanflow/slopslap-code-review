import type { Metadata } from 'next';
import Link from 'next/link';
import { ReviewHistory } from '@/components/review-history';
import { readApiUrl } from '@/lib/api-url';

export const metadata: Metadata = { title: 'Reviews · Slopslap' };

interface Props {
  params: Promise<{ repositoryId: string }>;
  searchParams: Promise<{ after?: string | string[] }>;
}

export default async function RepositoryPage({ params, searchParams }: Props) {
  const [{ repositoryId }, { after }] = await Promise.all([params, searchParams]);
  return (
    <main className="mx-auto max-w-3xl px-4 py-12">
      <Link href="/" className="text-sm underline underline-offset-4 hover:no-underline">
        All repositories
      </Link>
      <ReviewHistory
        apiUrl={readApiUrl()}
        repositoryId={repositoryId}
        after={typeof after === 'string' ? after : undefined}
      />
    </main>
  );
}
