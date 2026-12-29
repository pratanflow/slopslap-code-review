import type { Metadata } from 'next';
import { connection } from 'next/server';
import { OperationsPanel } from '@/components/operations-panel';
import { readApiUrl } from '@/lib/api-url';

export const metadata: Metadata = { title: 'Operations · Slopslap' };

export default async function OperationsPage() {
  // Read API_URL when the server runs, not when it is built.
  await connection();
  const apiUrl = await readApiUrl();
  return <OperationsPanel apiUrl={apiUrl} />;
}
