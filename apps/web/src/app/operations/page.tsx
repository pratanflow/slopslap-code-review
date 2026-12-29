import type { Metadata } from 'next';
import { connection } from 'next/server';
import { OperationsPanel } from '@/components/operations-panel';
import { SessionHeader } from '@/components/site-header';
import { readApiUrl } from '@/lib/api-url';

export const metadata: Metadata = { title: 'Operations · Slopslap' };

export default async function OperationsPage() {
  // Read API_URL when the server runs, not when it is built.
  await connection();
  const apiUrl = await readApiUrl();
  return (
    <>
      <SessionHeader apiUrl={apiUrl} />
      <main className="mx-auto w-full max-w-4xl px-4 pt-8 pb-20">
        <OperationsPanel apiUrl={apiUrl} />
      </main>
    </>
  );
}
