import { ChevronLeft } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { RepositorySettings } from '@/components/repository-settings';
import { SessionHeader } from '@/components/site-header';
import { readApiUrl } from '@/lib/api-url';

export const metadata: Metadata = { title: 'Settings · Slopslap' };

interface Props {
  params: Promise<{ repositoryId: string }>;
}

export default async function SettingsPage({ params }: Props) {
  await connection();
  const { repositoryId } = await params;
  const apiUrl = await readApiUrl();
  return (
    <>
      <SessionHeader apiUrl={apiUrl} />
      <main className="mx-auto w-full max-w-4xl px-4 pt-8 pb-20">
        <Link href="/" className="inline-flex items-center gap-1 text-sm text-zinc-600 transition-colors hover:text-zinc-900">
          <ChevronLeft aria-hidden className="size-4" /> All repositories
        </Link>
        <RepositorySettings apiUrl={apiUrl} repositoryId={repositoryId} />
      </main>
    </>
  );
}
