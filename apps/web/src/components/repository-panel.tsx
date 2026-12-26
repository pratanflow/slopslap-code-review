'use client';

import { FolderGit2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { DataDisclosure } from '@/components/data-disclosure';
import ActionSearchBar from '@/components/kokonutui/action-search-bar';
import { ReviewRequest } from '@/components/review-request';
import { Button } from '@/components/ui/button';
import {
  type ConnectedRepository,
  connectRepository,
  disconnectRepository,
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

export function RepositoryPanel({ apiUrl }: { apiUrl: string }) {
  // undefined means that the list has not loaded.
  const [list, setList] = useState<RepositoryList>();
  // undefined means that the choices have not loaded.
  const [available, setAvailable] = useState<RepositoryName[]>();
  const [availableError, setAvailableError] = useState('');
  const [selected, setSelected] = useState<RepositoryName>();
  const [status, setStatus] = useState<Status>({ place: 'list', progress: 'Loading your repositories…' });
  const [confirmingId, setConfirmingId] = useState<string>();
  const [reviewingId, setReviewingId] = useState<string>();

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
    });
  }

  function handleDisconnect({ id, owner, name }: ConnectedRepository) {
    setConfirmingId(undefined);
    void run('list', `Disconnecting ${owner}/${name}…`, () => disconnectRepository(apiUrl, id));
  }

  const busy = status.progress !== undefined;
  const connected = new Set(list?.repositories.map(fullName));
  const choices = available?.filter((repository) => !connected.has(fullName(repository)));

  return (
    <div className="mt-8 flex w-full flex-col gap-8">
      <section aria-labelledby="repositories-title">
        <h2 id="repositories-title" className="text-lg font-medium">
          Connected repositories
        </h2>
        {list?.repositories.length === 0 && !list.incomplete && (
          <p className="mt-2 text-neutral-600">You have no connected repositories.</p>
        )}
        {list && list.repositories.length > 0 && (
          <ul className="mt-3 divide-y rounded-lg border">
            {list.repositories.map((repository) => (
              <li key={repository.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
                <div className="min-w-0">
                  <p className="font-medium break-words">
                    {repository.owner}/{repository.name}
                  </p>
                  <p className="text-sm text-neutral-600">Connected · Your access: {repository.permission}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {repository.permission !== 'read' && reviewingId !== repository.id && (
                    <Button
                      variant="outline"
                      aria-label={`Request a review in ${repository.owner}/${repository.name}`}
                      onClick={() => setReviewingId(repository.id)}
                    >
                      Request review
                    </Button>
                  )}
                  {repository.permission === 'admin' && confirmingId !== repository.id && (
                    <Button
                      variant="outline"
                      disabled={busy}
                      aria-label={`Disconnect ${repository.owner}/${repository.name}`}
                      onClick={() => setConfirmingId(repository.id)}
                    >
                      Disconnect
                    </Button>
                  )}
                </div>
                {confirmingId === repository.id && (
                  <div role="group" aria-label="Confirm disconnection" className="flex w-full flex-col gap-2 text-sm">
                    <p>
                      Everyone loses access to this repository&apos;s Slopslap data now. An administrator can restore it
                      by connecting again within 30 days. After that, it is deleted.
                    </p>
                    <div className="flex gap-2">
                      <Button autoFocus variant="outline" onClick={() => setConfirmingId(undefined)}>
                        Cancel
                      </Button>
                      <Button variant="destructive" disabled={busy} onClick={() => handleDisconnect(repository)}>
                        Yes, disconnect
                      </Button>
                    </div>
                  </div>
                )}
                {reviewingId === repository.id && (
                  <ReviewRequest
                    apiUrl={apiUrl}
                    repositoryId={repository.id}
                    onClose={() => setReviewingId(undefined)}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
        {list?.incomplete && (
          <p className="mt-2 text-sm text-neutral-600">
            GitHub could not confirm access to every repository, so some may be missing. Reload the page to try again.
          </p>
        )}
        <StatusMessage place="list" status={status} />
      </section>

      <section aria-labelledby="connect-title" className="flex flex-col gap-4">
        <h2 id="connect-title" className="text-lg font-medium">
          Connect a repository
        </h2>
        <p className="text-sm text-neutral-600">
          You must be an administrator of the repository, and the Slopslap GitHub App must be installed on it.
        </p>
        {!choices && !availableError && (
          <p className="text-sm text-neutral-600">Loading the repositories that you can connect…</p>
        )}
        {availableError && (
          <p role="alert" className="text-sm text-destructive">
            {availableError}
          </p>
        )}
        {choices?.length === 0 && (
          <p className="text-sm text-neutral-600">There are no other repositories that you can connect.</p>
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
          <>
            <p className="text-sm break-words">
              Selected: <span className="font-medium">{fullName(selected)}</span>
            </p>
            <DataDisclosure />
            <Button className="self-start" disabled={busy} onClick={() => handleConnect(selected)}>
              Connect {fullName(selected)}
            </Button>
          </>
        )}
        <StatusMessage place="form" status={status} />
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
      <div aria-live="polite">{progress && <p className="mt-2 text-neutral-600">{progress}</p>}</div>
      {error && (
        <p role="alert" className="mt-2 text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
