import type { Metadata } from 'next';
import { SetupPanel } from '@/components/setup-panel';
import { readApiUrl } from '@/lib/api-url';

export const metadata: Metadata = { title: 'Set up · Slopslap' };

interface Props {
  searchParams: Promise<{ problem?: string | string[]; error?: string | string[] }>;
}

export default async function SetupPage({ searchParams }: Props) {
  const { problem, error } = await searchParams;
  return (
    <SetupPanel
      apiUrl={readApiUrl()}
      appProblem={typeof problem === 'string' ? problem : undefined}
      signInFailed={error !== undefined}
    />
  );
}
