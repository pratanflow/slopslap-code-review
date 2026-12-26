import { SessionPanel } from '@/components/session-panel';

interface Props {
  searchParams: Promise<{ error?: string | string[] }>;
}

// Reading searchParams renders this page on each request, so API_URL is read
// when the server runs and one Docker image works in every environment.
export default async function HomePage({ searchParams }: Props) {
  const { error } = await searchParams;

  return (
    <main className="mx-auto max-w-2xl px-4 py-16">
      <h1 className="text-2xl font-semibold">Slopslap</h1>
      <p className="mt-2 text-neutral-600">Evidence-backed pull request reviews. Reviews run, but their reports are not available yet.</p>
      <SessionPanel
        apiUrl={process.env.API_URL ?? 'http://localhost:3000'}
        signInFailed={error !== undefined}
      />
    </main>
  );
}
