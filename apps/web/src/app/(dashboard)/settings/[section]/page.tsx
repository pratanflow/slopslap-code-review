import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { SettingsPanel } from '@/components/settings-panel';
import { readApiUrl } from '@/lib/api-url';
import { SETTINGS } from '@/lib/navigation';

export const metadata: Metadata = { title: 'Settings · Slopslap' };

interface Props {
  params: Promise<{ section: string }>;
}

export default async function SettingsSectionPage({ params }: Props) {
  await connection();
  const { section } = await params;
  const found = SETTINGS.find(({ id, href }) => id === section && href !== '/settings');
  if (!found) notFound();
  return <SettingsPanel apiUrl={await readApiUrl()} section={found.id} />;
}
