import type { Metadata } from 'next';
import { connection } from 'next/server';
import { ReviewTrace } from '@/components/review-trace';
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
  return <ReviewTrace apiUrl={apiUrl} id={decodeURIComponent(id)} />;
}
