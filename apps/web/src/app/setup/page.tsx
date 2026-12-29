import type { Metadata } from 'next';
import { SetupPanel } from '@/components/setup-panel';
import { readApiUrl } from '@/lib/api-url';

export const metadata: Metadata = { title: 'Set up · Slopslap' };

interface Props {
  searchParams: Promise<{ problem?: string | string[]; error?: string | string[]; connected?: string | string[] }>;
}

export default async function SetupPage({ searchParams }: Props) {
  const { problem, error, connected } = await searchParams;
  return (
    <SetupPanel
      apiUrl={await readApiUrl()}
      appProblem={typeof problem === 'string' ? problem : undefined}
      signInFailed={error !== undefined}
      isConnected={connected !== undefined}
    />
  );
}
