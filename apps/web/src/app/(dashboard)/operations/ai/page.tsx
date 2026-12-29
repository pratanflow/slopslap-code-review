import type { Metadata } from 'next';
import { connection } from 'next/server';
import { AiChoice } from '@/components/ai-choice';
import { readApiUrl } from '@/lib/api-url';

export const metadata: Metadata = { title: 'AI settings · Slopslap' };

export default async function AiPage() {
  // Read API_URL when the server runs, not when it is built.
  await connection();
  const apiUrl = await readApiUrl();
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">AI</h1>
      <p className="mt-1 mb-6 text-zinc-600">What reviews your code. A change applies to the next review.</p>
      <AiChoice apiUrl={apiUrl} />
    </>
  );
}
