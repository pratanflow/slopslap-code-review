import type { Metadata } from 'next';
import Link from 'next/link';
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
  return (
    <main className="mx-auto max-w-3xl px-4 py-12">
      <Link
        href={`/repositories/${repositoryId}`}
        className="text-sm underline underline-offset-4 hover:no-underline"
      >
        All reviews of this repository
      </Link>
      <ReviewReport apiUrl={readApiUrl()} repositoryId={repositoryId} reviewId={reviewId} />
    </main>
  );
}
