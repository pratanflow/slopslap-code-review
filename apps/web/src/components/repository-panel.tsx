'use client';

import { ChevronRight, FolderGit2, Plus, Settings } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useState } from 'react';
import { Panel } from '@/components/kokonutui/ai-test-results';
import InlineAlert from '@/components/kokonutui/inline-alert';
import Loader from '@/components/kokonutui/loader';
import { LoadStatus } from '@/components/load-status';
import { OverviewView } from '@/components/overview-view';
import { RepositoryPicker } from '@/components/repository-picker';
import { Button } from '@/components/ui/button';
import { usePolled } from '@/hooks/use-polled';
import { fetchOverview } from '@/lib/overview';
import { fullName } from '@/lib/repositories';

/** The overview shows only finished reviews. Each refresh makes Slopslap check every repository with GitHub. */
const REFRESH_INTERVAL_MS = 5 * 60_000;
const isActive = () => false;

/** The repositories first, because each of them leads to its reviews. The numbers come after them. */
export function RepositoryPanel({ apiUrl, isOperator }: { apiUrl: string; isOperator: boolean }) {
  const load = useCallback(() => fetchOverview(apiUrl), [apiUrl]);
  const { data: overview, error, refresh } = usePolled(load, isActive, REFRESH_INTERVAL_MS);
  const [isAdding, setIsAdding] = useState(false);
  const repositories = overview?.repositories;
  const isEmpty = repositories?.length === 0 && !overview?.incomplete;
  const showsPicker = repositories !== undefined && (isEmpty || isAdding);

  return (
    <div className="flex w-full flex-col gap-12">
      <section aria-labelledby="repositories-title" className="flex flex-col gap-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 id="repositories-title" className="text-3xl font-semibold tracking-tight">
              {isEmpty ? 'Choose what to review' : 'Repositories'}
            </h1>
            <p className="mt-1 text-zinc-600">
              {isEmpty
                ? 'Slopslap reviews the pull requests of the repositories that you choose.'
                : 'Open one to see its reviews.'}
            </p>
          </div>
          {repositories && !isEmpty && (
            <Button variant={isAdding ? 'outline' : 'default'} aria-expanded={isAdding} onClick={() => setIsAdding(!isAdding)}>
              {isAdding ? 'Close' : <><Plus aria-hidden /> Add repository</>}
            </Button>
          )}
        </div>
        {error !== undefined && (
          <LoadStatus apiUrl={apiUrl} subject="your repositories" isLoaded={overview !== undefined} error={error} />
        )}
        {!overview && error === undefined && <Loader size="sm" title="Loading your repositories…" className="min-h-64" />}
        {showsPicker && (
          <Panel className="p-5">
            <RepositoryPicker
              apiUrl={apiUrl}
              isOperator={isOperator}
              isFirst={isEmpty}
              connected={repositories}
              onConnected={() => {
                setIsAdding(false);
                refresh();
              }}
            />
          </Panel>
        )}
        {repositories && repositories.length > 0 && (
          <Panel>
            <ul className="p-1.5">
              {repositories.map((repository) => (
                <li key={repository.id}>
                  <div className="group relative flex items-center gap-3 rounded-xl px-3 py-3 transition-colors duration-150 hover:bg-zinc-50">
                    <span
                      aria-hidden
                      className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-zinc-100 text-zinc-700"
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
      </section>
      {overview && !isEmpty && (
        <section aria-labelledby="overview-title">
          <h2 id="overview-title" className="text-xl font-semibold tracking-tight">
            Results so far
          </h2>
          <p className="mt-1 mb-4 text-sm text-zinc-600">All reviews of these repositories.</p>
          <OverviewView overview={overview} />
        </section>
      )}
    </div>
  );
}
