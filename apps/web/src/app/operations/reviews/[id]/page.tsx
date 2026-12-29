import { ChevronLeft } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { ReviewTrace } from '@/components/review-trace';
import { SessionHeader } from '@/components/site-header';
import { readApiUrl } from '@/lib/api-url';

export const metadata: Metadata = { title: 'Trace · Slopslap' };

interface Props {
  /** Of a review, or of the request that led to it. */
  params: Promise<{ id: string }>;
}

export default async function TracePage({ params }: Props) {
  await connection();
  const { id } = await params;
  const apiUrl = await readApiUrl();
  return (
    <>
      <SessionHeader apiUrl={apiUrl} />
      <main className="mx-auto w-full max-w-4xl px-4 pt-8 pb-20">
        <Link
          href="/operations"
          className="mb-3 inline-flex items-center gap-1 text-sm text-zinc-600 transition-colors hover:text-zinc-900"
        >
          <ChevronLeft aria-hidden className="size-4" /> Operations
        </Link>
        <ReviewTrace apiUrl={apiUrl} id={decodeURIComponent(id)} />
      </main>
    </>
  );
}
