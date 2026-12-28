'use client';

import { ChevronRight, FolderGit2, Settings } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { DataDisclosure } from '@/components/data-disclosure';
import ActionSearchBar from '@/components/kokonutui/action-search-bar';
import { Panel } from '@/components/kokonutui/ai-test-results';
import InlineAlert from '@/components/kokonutui/inline-alert';
import Loader from '@/components/kokonutui/loader';
import StackedEmptyState from '@/components/kokonutui/stacked-empty-state';
import { LoadStatus } from '@/components/load-status';
import { OverviewPlaceholder, OverviewView } from '@/components/overview-view';
import { Button } from '@/components/ui/button';
import { usePolled } from '@/hooks/use-polled';
import { fetchOverview } from '@/lib/overview';
import {
  connectRepository,
  fetchAvailableRepositories,
  type RepositoryName,
} from '@/lib/repositories';
import { describeError } from '@/lib/request';

/** The overview shows only finished reviews. Each refresh makes Slopslap check every repository with GitHub. */
const REFRESH_INTERVAL_MS = 5 * 60_000;
const isActive = () => false;

export function RepositoryPanel({ apiUrl }: { apiUrl: string }) {
  const load = useCallback(() => fetchOverview(apiUrl), [apiUrl]);
  const { data: overview, error, refresh } = usePolled(load, isActive, REFRESH_INTERVAL_MS);
  // undefined means that the choices have not loaded.
  const [available, setAvailable] = useState<RepositoryName[]>();
  const [availableError, setAvailableError] = useState('');
  const [selected, setSelected] = useState<RepositoryName>();
  const [connecting, setConnecting] = useState<{ progress?: string; error?: string }>({});

  useEffect(() => {
    fetchAvailableRepositories(apiUrl).then(setAvailable, (cause) => setAvailableError(describeError(cause)));
  }, [apiUrl]);

  async function handleConnect({ owner, name }: RepositoryName) {
    setConnecting({ progress: `Connecting ${owner}/${name}…` });
    try {
      await connectRepository(apiUrl, owner, name);
      setSelected(undefined);
      setConnecting({});
      refresh();
    } catch (cause) {
      setConnecting({ error: describeError(cause) });
    }
  }

  const repositories = overview?.repositories;
  const isEmpty = repositories?.length === 0;
  // Without repositories, the empty list says all there is to say.
  const showsOverview = !isEmpty && (overview !== undefined || error === undefined);
  // The page always needs one main heading.
  const ListTitle = showsOverview ? 'h2' : 'h1';
  const connected = new Set(repositories?.map(fullName));
  const choices = available?.filter((repository) => !connected.has(fullName(repository)));

  return (
    <div className="flex w-full flex-col gap-12">
      {error !== undefined && (
        <LoadStatus apiUrl={apiUrl} subject="your repositories" isLoaded={overview !== undefined} error={error} />
      )}
      {showsOverview && (
        <section aria-labelledby="overview-title">
          <h1 id="overview-title" className="text-3xl font-semibold tracking-tight">
            Overview
          </h1>
          <p className="mt-1 mb-6 text-zinc-600">All reviews of the repositories that you can access.</p>
          {overview ? <OverviewView overview={overview} /> : <OverviewPlaceholder />}
        </section>
      )}

      <section aria-labelledby="repositories-title">
        <ListTitle id="repositories-title" className="text-xl font-semibold tracking-tight">
          Repositories
        </ListTitle>
        <p className="mt-1 text-zinc-600">Open a repository to see its reviews and reports.</p>
        <div className="mt-6">
          {!overview && error === undefined && (
            <Loader size="sm" title="Loading your repositories…" className="min-h-64" />
          )}
          {isEmpty && !overview?.incomplete && (
            <StackedEmptyState
              className="py-10"
              icon={FolderGit2}
              title="No connected repositories"
              description="Connect one below, and Slopslap reviews its pull requests."
            />
          )}
          {repositories && repositories.length > 0 && (
            <Panel>
              <ul className="p-1.5">
                {repositories.map((repository) => (
                  <li key={repository.id}>
                    <div className="group relative flex items-center gap-3 rounded-xl px-3 py-3 transition-colors duration-150 hover:bg-zinc-50">
                      <span
                        aria-hidden
                        className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-zinc-900 text-white"
                      >
                        <FolderGit2 className="size-4" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <Link
                          href={`/repositories/${repository.id}`}
                          // The link covers the whole row.
                          className="font-medium break-words outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-zinc-400"
                        >
                          {fullName(repository)}
                        </Link>
                        <p className="text-[13px] text-zinc-600">Your access: {repository.permission}</p>
                      </div>
                      {repository.permission === 'admin' && (
                        // Above the link of the row.
                        <Button asChild variant="ghost" size="sm" className="relative z-10 text-zinc-600">
                          <Link
                            href={`/repositories/${repository.id}/settings`}
                            aria-label={`Settings of ${fullName(repository)}`}
                          >
                            <Settings aria-hidden /> Settings
                          </Link>
                        </Button>
                      )}
                      <ChevronRight
                        aria-hidden
                        className="size-4 shrink-0 text-zinc-400 transition-transform duration-150 group-hover:translate-x-0.5"
                      />
                    </div>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
          {overview?.incomplete && (
            <InlineAlert className="mt-4" tone="warning" title="Some repositories may be missing">
              GitHub could not confirm access to every repository. Reload the page to try again. If that does not help, sign out
              and sign in again.
            </InlineAlert>
          )}
        </div>
      </section>

      <section aria-labelledby="connect-title">
        <h2 id="connect-title" className="text-xl font-semibold tracking-tight">
          Connect a repository
        </h2>
        <p className="text-sm text-zinc-600">
          You must be an administrator of the repository, and the Slopslap GitHub App must be installed on it.
        </p>
        <div className="mt-4 flex flex-col gap-4">
          {!choices && !availableError && (
            <p className="text-sm text-zinc-600">Loading the repositories that you can connect…</p>
          )}
          {availableError && <InlineAlert role="alert" tone="error" title={availableError} />}
          {choices?.length === 0 && (
            <p className="text-sm text-zinc-600">There are no other repositories that you can connect.</p>
          )}
          {choices && choices.length > 0 && (
            <ActionSearchBar
              className="max-w-none"
              label="Repository to connect"
              placeholder="Search your repositories…"
              items={choices.map((repository) => ({
                id: fullName(repository),
                label: fullName(repository),
                icon: <FolderGit2 className="size-4" />,
              }))}
              onSelect={({ id }) => {
                setSelected(choices.find((repository) => fullName(repository) === id));
                setConnecting((current) => (current.progress ? current : {}));
              }}
            />
          )}
          {/* The disclosure comes before the button, so it is read before connecting (NFR-SEC-006). */}
          {selected && (
            <Panel className="flex flex-col gap-4 p-5">
              <p className="text-sm break-words">
                Selected: <span className="font-medium">{fullName(selected)}</span>
              </p>
              <DataDisclosure apiUrl={apiUrl} />
              <Button className="self-start" disabled={connecting.progress !== undefined} onClick={() => void handleConnect(selected)}>
                Connect {fullName(selected)}
              </Button>
            </Panel>
          )}
          <StatusMessage {...connecting} />
        </div>
      </section>
    </div>
  );
}

function fullName({ owner, name }: RepositoryName): string {
  return `${owner}/${name}`;
}

function StatusMessage({ progress, error }: { progress?: string; error?: string }) {
  // The live region stays on the page while empty, because screen readers announce only changes to it.
  return (
    <div className="text-sm">
      <div aria-live="polite">{progress && <p className="mt-3 text-zinc-600">{progress}</p>}</div>
      {error && <InlineAlert role="alert" className="mt-3" tone="error" title={error} />}
    </div>
  );
}
