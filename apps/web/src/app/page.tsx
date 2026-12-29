import { SessionPanel } from '@/components/session-panel';
import { readApiUrl } from '@/lib/api-url';

interface Props {
  searchParams: Promise<{ error?: string | string[] }>;
}

// Reading searchParams renders this page on each request, so API_URL is read
// when the server runs and one Docker image works in every environment.
export default async function HomePage({ searchParams }: Props) {
  const { error } = await searchParams;

  return <SessionPanel apiUrl={await readApiUrl()} signInFailed={error !== undefined} />;
}
