import type { Metadata } from 'next';
import { connection } from 'next/server';
import { SettingsPanel } from '@/components/settings-panel';
import { readApiUrl } from '@/lib/api-url';

export const metadata: Metadata = { title: 'Settings · Slopslap' };

export default async function SettingsPage() {
  // Read API_URL when the server runs, not when it is built.
  await connection();
  return <SettingsPanel apiUrl={await readApiUrl()} section="domain" />;
}
