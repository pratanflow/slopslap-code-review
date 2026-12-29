import type { Metadata } from 'next';
import { connection } from 'next/server';
import { RepositorySettings } from '@/components/repository-settings';
import { readApiUrl } from '@/lib/api-url';

export const metadata: Metadata = { title: 'Settings · Slopslap' };

interface Props {
  params: Promise<{ repositoryId: string }>;
}

export default async function SettingsPage({ params }: Props) {
  await connection();
  const { repositoryId } = await params;
  const apiUrl = await readApiUrl();
  return <RepositorySettings apiUrl={apiUrl} repositoryId={repositoryId} />;
}
