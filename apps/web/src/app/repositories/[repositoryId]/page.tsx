import { ChevronLeft } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { ReviewHistory } from '@/components/review-history';
import { SessionHeader } from '@/components/site-header';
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
    <>
      <SessionHeader apiUrl={apiUrl} />
      <main className="mx-auto w-full max-w-4xl px-4 pt-8 pb-20">
        <Link href="/" className="inline-flex items-center gap-1 text-sm text-zinc-600 transition-colors hover:text-zinc-900">
          <ChevronLeft aria-hidden className="size-4" /> All repositories
        </Link>
        <ReviewHistory
          apiUrl={apiUrl}
          repositoryId={repositoryId}
          after={typeof after === 'string' ? after : undefined}
        />
      </main>
    </>
  );
}
