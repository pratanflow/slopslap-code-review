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
import { OverviewPlaceholder, OverviewView } from '@/components/overview-view';
import { Button } from '@/components/ui/button';
import { usePolled } from '@/hooks/use-polled';
import { fetchOverview } from '@/lib/overview';
import {
  connectRepository,
  fetchAvailableRepositories,
  fetchRepositories,
  type RepositoryList,
  type RepositoryName,
} from '@/lib/repositories';
import { describeError } from '@/lib/request';

/** Where a message belongs, so that it appears next to the control that caused it. */
type Place = 'list' | 'form';

interface Status {
  place: Place;
  /** Describes the running action. Buttons stay disabled while it is set. */
  progress?: string;
  error?: string;
}

/** The overview shows only finished reviews, so it needs no fast updates. */
const isActive = () => false;

export function RepositoryPanel({ apiUrl }: { apiUrl: string }) {
  // undefined means that the list has not loaded.
  const [list, setList] = useState<RepositoryList>();
  // undefined means that the choices have not loaded.
  const [available, setAvailable] = useState<RepositoryName[]>();
  const [availableError, setAvailableError] = useState('');
  const [selected, setSelected] = useState<RepositoryName>();
  const [status, setStatus] = useState<Status>({ place: 'list', progress: 'Loading your repositories…' });
  const loadOverview = useCallback(() => fetchOverview(apiUrl), [apiUrl]);
  const { data: overview, error: overviewError, refresh: refreshOverview } = usePolled(loadOverview, isActive);

  const run = useCallback(
    async (place: Place, progress: string, action?: () => Promise<void>) => {
      setStatus({ place, progress });
      try {
        await action?.();
        setList(await fetchRepositories(apiUrl));
        setStatus({ place });
      } catch (cause) {
        setStatus({ place, error: describeError(cause) });
      }
    },
    [apiUrl],
  );

  useEffect(() => {
    void run('list', 'Loading your repositories…');
    fetchAvailableRepositories(apiUrl).then(setAvailable, (cause) => setAvailableError(describeError(cause)));
  }, [run, apiUrl]);

  function handleConnect({ owner, name }: RepositoryName) {
    void run('form', `Connecting ${owner}/${name}…`, async () => {
      await connectRepository(apiUrl, owner, name);
      setSelected(undefined);
      refreshOverview();
    });
  }

  const isEmpty = list?.repositories.length === 0;
  // The page always needs one main heading.
  const ListTitle = isEmpty ? 'h1' : 'h2';
  const busy = status.progress !== undefined;
  const connected = new Set(list?.repositories.map(fullName));
  const choices = available?.filter((repository) => !connected.has(fullName(repository)));

  return (
    <div className="flex w-full flex-col gap-12">
      {/* Without repositories, the empty list says all there is to say. */}
      {!isEmpty && (
        <section aria-labelledby="overview-title">
          <h1 id="overview-title" className="text-3xl font-semibold tracking-tight">
            Overview
          </h1>
          <p className="mt-1 mb-6 text-zinc-600">All reviews of the repositories that you can access.</p>
          {overviewError !== undefined && (
            <InlineAlert
              role="alert"
              className="mb-4"
              tone={overview ? 'warning' : 'error'}
              title={describeError(overviewError)}
            >
              {overview && 'These numbers may be out of date.'}
            </InlineAlert>
          )}
          {overview && <OverviewView overview={overview} />}
          {!overview && overviewError === undefined && <OverviewPlaceholder />}
        </section>
      )}

      <section aria-labelledby="repositories-title">
        <ListTitle id="repositories-title" className="text-xl font-semibold tracking-tight">
          Repositories
        </ListTitle>
        <p className="mt-1 text-zinc-600">Open a repository to see its reviews and reports.</p>
        <div className="mt-6">
          {!list && !status.error && <Loader size="sm" title="Loading your repositories…" className="min-h-64" />}
          {list?.repositories.length === 0 && !list.incomplete && (
            <StackedEmptyState
              className="py-10"
              icon={FolderGit2}
              title="No connected repositories"
              description="Connect one below, and Slopslap reviews its pull requests."
            />
          )}
          {list && list.repositories.length > 0 && (
            <Panel>
              <ul className="p-1.5">
                {list.repositories.map((repository) => (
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
          {list?.incomplete && (
            <InlineAlert className="mt-4" tone="warning" title="Some repositories may be missing">
              GitHub could not confirm access to every repository. Reload the page to try again.
            </InlineAlert>
          )}
          <StatusMessage place="list" status={list ? status : { ...status, progress: undefined }} />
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
                setStatus((current) => (current.progress ? current : { place: 'form' }));
              }}
            />
          )}
          {/* The disclosure comes before the button, so it is read before connecting (NFR-SEC-006). */}
          {selected && (
            <Panel className="flex flex-col gap-4 p-5">
              <p className="text-sm break-words">
                Selected: <span className="font-medium">{fullName(selected)}</span>
              </p>
              <DataDisclosure />
              <Button className="self-start" disabled={busy} onClick={() => handleConnect(selected)}>
                Connect {fullName(selected)}
              </Button>
            </Panel>
          )}
          <StatusMessage place="form" status={status} />
        </div>
      </section>
    </div>
  );
}

function fullName({ owner, name }: RepositoryName): string {
  return `${owner}/${name}`;
}

function StatusMessage({ place, status }: { place: Place; status: Status }) {
  const { progress, error } = status.place === place ? status : {};
  // The live region stays on the page while empty, because screen readers announce only changes to it.
  return (
    <div className="text-sm">
      <div aria-live="polite">{progress && <p className="mt-3 text-zinc-600">{progress}</p>}</div>
      {error && <InlineAlert role="alert" className="mt-3" tone="error" title={error} />}
    </div>
  );
}
