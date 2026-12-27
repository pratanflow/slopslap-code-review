'use client';

import { useCallback, useState } from 'react';
import { DataDisclosure } from '@/components/data-disclosure';
import { Panel, StatusMark } from '@/components/kokonutui/ai-test-results';
import HoldButton from '@/components/kokonutui/hold-button';
import InlineAlert from '@/components/kokonutui/inline-alert';
import { LoadStatus } from '@/components/load-status';
import { Button } from '@/components/ui/button';
import { usePolled } from '@/hooks/use-polled';
import {
  connectRepository,
  disconnectRepository,
  fetchSettings,
  type RepositoryName,
  type RepositorySettings as Settings,
} from '@/lib/repositories';
import { describeError } from '@/lib/request';

interface Props {
  apiUrl: string;
  repositoryId: string;
}

const isActive = () => false;

/** Shows the connection of one repository, and lets an administrator end or restore it (FR-DASH-003). */
export function RepositorySettings({ apiUrl, repositoryId }: Props) {
  // Set after a disconnection on this page. The API then says nothing about the repository.
  const [disconnected, setDisconnected] = useState<RepositoryName>();
  return (
    <>
      <h1 className="mt-3 text-3xl font-semibold tracking-tight">Settings</h1>
      {disconnected ? (
        <Disconnected apiUrl={apiUrl} repository={disconnected} onConnected={() => setDisconnected(undefined)} />
      ) : (
        <Connected apiUrl={apiUrl} repositoryId={repositoryId} onDisconnected={setDisconnected} />
      )}
    </>
  );
}

function Connected({ apiUrl, repositoryId, onDisconnected }: Props & { onDisconnected: (name: RepositoryName) => void }) {
  const load = useCallback(() => fetchSettings(apiUrl, repositoryId), [apiUrl, repositoryId]);
  const { data, error } = usePolled(load, isActive);
  const { run, isBusy, failure } = useAction();
  return (
    <>
      {data && <p className="mt-1 break-words text-zinc-600">{fullName(data)}</p>}
      <LoadStatus apiUrl={apiUrl} subject="the settings" isLoaded={data !== undefined} error={error} />
      {data && (
        <div className="mt-6 flex flex-col gap-6">
          <ConnectionStatus settings={data} />
          <Panel className="p-5">
            <h2 className="font-medium">Disconnect this repository</h2>
            <p className="mt-1 text-sm text-zinc-600">
              Automatic reviews stop, and everyone loses access to its Slopslap data now. An administrator can restore it
              by connecting again within 30 days. After that, it is deleted.
            </p>
            <HoldButton
              className="mt-4"
              disabled={isBusy}
              holdDuration={900}
              completeLabel="Disconnecting"
              onHoldComplete={() =>
                run(async () => {
                  await disconnectRepository(apiUrl, repositoryId);
                  onDisconnected(data);
                })
              }
            >
              Hold to disconnect
            </HoldButton>
          </Panel>
          {failure && <InlineAlert role="alert" tone="error" title={failure} />}
        </div>
      )}
    </>
  );
}

export function ConnectionStatus({ settings: { missingPermissions } }: { settings: Settings }) {
  if (missingPermissions.length > 0) {
    return (
      <InlineAlert tone="warning" title="Connected, but reviews cannot work">
        The Slopslap GitHub App needs these permissions: {missingPermissions.join(', ')}. Someone who manages the App
        installation can accept them on GitHub.
      </InlineAlert>
    );
  }
  return (
    <Panel className="flex items-center gap-3 p-5">
      <StatusMark tone="pass" />
      <div>
        <h2 className="font-medium">Connected</h2>
        <p className="text-sm text-zinc-600">
          Slopslap has the GitHub permissions it needs to review pull requests and write comments.
        </p>
      </div>
    </Panel>
  );
}

function Disconnected({ apiUrl, repository, onConnected }: { apiUrl: string; repository: RepositoryName; onConnected: () => void }) {
  const { run, isBusy, failure } = useAction();
  return (
    <div className="mt-6 flex flex-col gap-6">
      <InlineAlert role="status" tone="neutral" title={`${fullName(repository)} is disconnected`}>
        Connect it again within 30 days to restore its reviews and reports.
      </InlineAlert>
      {/* The disclosure comes before the button, so it is read before connecting (NFR-SEC-006). */}
      <Panel className="p-5">
        <DataDisclosure />
      </Panel>
      <Button
        className="self-start"
        disabled={isBusy}
        onClick={() =>
          run(async () => {
            await connectRepository(apiUrl, repository.owner, repository.name);
            onConnected();
          })
        }
      >
        {isBusy ? 'Connecting…' : 'Connect again'}
      </Button>
      {failure && <InlineAlert role="alert" tone="error" title={failure} />}
    </div>
  );
}

function useAction() {
  const [state, setState] = useState<{ isBusy: boolean; failure?: string }>({ isBusy: false });
  async function run(action: () => Promise<void>) {
    setState({ isBusy: true });
    try {
      await action();
      setState({ isBusy: false });
    } catch (cause) {
      setState({ isBusy: false, failure: describeError(cause) });
    }
  }
  return { ...state, run: (action: () => Promise<void>) => void run(action) };
}

function fullName({ owner, name }: RepositoryName): string {
  return `${owner}/${name}`;
}
