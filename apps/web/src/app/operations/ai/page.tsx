import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { AiChoice } from '@/components/ai-choice';
import { SessionHeader } from '@/components/site-header';
import { readApiUrl } from '@/lib/api-url';

export const metadata: Metadata = { title: 'AI settings · Slopslap' };

export default async function AiPage() {
  // Read API_URL when the server runs, not when it is built.
  await connection();
  const apiUrl = readApiUrl();
  return (
    <>
      <SessionHeader apiUrl={apiUrl} />
      <main className="mx-auto w-full max-w-4xl px-4 pt-8 pb-20">
        <Link href="/operations" className="text-sm text-zinc-600 underline underline-offset-4">
          Operations
        </Link>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">AI settings</h1>
        <p className="mt-1 mb-6 text-zinc-600">What reviews the code. A change applies to the next review.</p>
        <AiChoice apiUrl={apiUrl} />
      </main>
    </>
  );
}
