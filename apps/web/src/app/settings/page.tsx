import type { Metadata } from 'next';
import { connection } from 'next/server';
import { SettingsPanel } from '@/components/settings-panel';
import { SessionHeader } from '@/components/site-header';
import { readApiUrl } from '@/lib/api-url';

export const metadata: Metadata = { title: 'Settings · Slopslap' };

export default async function SettingsPage() {
  // Read API_URL when the server runs, not when it is built.
  await connection();
  const apiUrl = await readApiUrl();
  return (
    <>
      <SessionHeader apiUrl={apiUrl} />
      <main className="mx-auto w-full max-w-4xl px-4 pt-8 pb-20">
        <h1 className="text-3xl font-semibold tracking-tight">Settings</h1>
        <p className="mt-1 mb-6 text-zinc-600">The machine that runs Slopslap, and who may change it.</p>
        <SettingsPanel apiUrl={apiUrl} />
      </main>
    </>
  );
}
