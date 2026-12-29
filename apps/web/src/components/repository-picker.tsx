'use client';

import { ArrowUpRight } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { DataDisclosure } from '@/components/data-disclosure';
import InlineAlert from '@/components/kokonutui/inline-alert';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { connectRepository, fetchAvailableRepositories, fullName, type RepositoryName } from '@/lib/repositories';
import { describeError } from '@/lib/request';
import { fetchAiSettings } from '@/lib/setup';

/** With more, a search field helps, and choosing all of them is probably not what the user wants. */
const FEW = 8;

interface Props {
  apiUrl: string;
  isOperator: boolean;
  /** The first choice. The user has just chosen these repositories on GitHub, so all of them start selected. */
  isFirst: boolean;
  connected: RepositoryName[];
  /** This person has just agreed to how the AI gets the code, so a reminder is enough. */
  hasAgreed?: boolean;
  onConnected: () => void;
}

/** Connects repositories, so that Slopslap reviews their pull requests (FR-REPO-001). */
export function RepositoryPicker({ apiUrl, isOperator, isFirst, connected, hasAgreed, onConnected }: Props) {
  // undefined means that the choices have not loaded.
  const [available, setAvailable] = useState<RepositoryName[]>();
  const [loadError, setLoadError] = useState('');
  const [installUrl, setInstallUrl] = useState<string | null>(null);
  /** What the user has changed. The others keep their first value. */
  const [changed, setChanged] = useState<Record<string, boolean>>({});
  const [progress, setProgress] = useState('');
  const [failures, setFailures] = useState<string[]>([]);

  const load = useCallback(() => {
    fetchAvailableRepositories(apiUrl).then(
      (repositories) => {
        setAvailable(repositories);
        setLoadError('');
      },
      (cause) => setLoadError(describeError(cause)),
    );
  }, [apiUrl]);
  useEffect(() => {
    load();
    // The user may come back from GitHub with another choice.
    const refresh = () => document.hidden || load();
    document.addEventListener('visibilitychange', refresh);
    return () => document.removeEventListener('visibilitychange', refresh);
  }, [load]);
  useEffect(() => {
    // Without the address, the rest still works.
    if (isOperator) fetchAiSettings(apiUrl).then((ai) => setInstallUrl(ai.installUrl), () => {});
  }, [apiUrl, isOperator]);

  const known = new Set(connected.map(fullName));
  const choices = available?.filter((repository) => !known.has(fullName(repository)));
  const isSelected = (repository: RepositoryName) =>
    changed[fullName(repository)] ?? (choices?.length === 1 || (isFirst && choices!.length <= FEW));

  async function handleConnect(selected: RepositoryName[]) {
    const problems: string[] = [];
    setFailures([]);
    for (const repository of selected) {
      setProgress(`Connecting ${fullName(repository)}…`);
      try {
        await connectRepository(apiUrl, repository.owner, repository.name);
      } catch (cause) {
        problems.push(`${fullName(repository)}: ${describeError(cause)}`);
      }
    }
    setProgress('');
    setFailures(problems);
    if (problems.length < selected.length) onConnected();
  }

  return (
    <div className="flex flex-col gap-4">
      {loadError && <InlineAlert role="alert" tone="error" title={loadError} />}
      {!choices && !loadError && <p className="text-sm text-zinc-600">Loading your repositories…</p>}
      {choices && (
        <PickerForm
          choices={choices}
          isSelected={isSelected}
          onSelect={(repository, value) => setChanged((current) => ({ ...current, [fullName(repository)]: value }))}
          installUrl={installUrl}
          isBusy={progress !== ''}
          onConnect={() => void handleConnect(choices.filter(isSelected))}
          disclosure={<DataDisclosure apiUrl={apiUrl} isShort={hasAgreed} />}
        />
      )}
      {/* The live region stays on the page while empty, because screen readers announce only changes to it. */}
      <p aria-live="polite" className="text-sm text-zinc-600 empty:hidden">
        {progress}
      </p>
      {failures.map((failure) => (
        <InlineAlert key={failure} role="alert" tone="error" title={failure} />
      ))}
    </div>
  );
}

interface FormProps {
  choices: RepositoryName[];
  isSelected: (repository: RepositoryName) => boolean;
  onSelect: (repository: RepositoryName, isSelected: boolean) => void;
  /** Where GitHub asks which repositories the App may read. Null if only the operator knows. */
  installUrl: string | null;
  isBusy: boolean;
  onConnect: () => void;
  disclosure: React.ReactNode;
}

export function PickerForm({ choices, isSelected, onSelect, installUrl, isBusy, onConnect, disclosure }: FormProps) {
  const [search, setSearch] = useState('');
  const selected = choices.filter(isSelected).length;
  if (choices.length === 0) {
    return (
      <>
        <p className="text-sm text-zinc-600">
          {installUrl
            ? 'GitHub asks which repositories Slopslap may read. Choose them, press Install or Save, and they appear here.'
            : 'There are no other repositories that you can add. You must be an administrator of the repository, and the operator must have given Slopslap access to it on GitHub.'}
        </p>
        {installUrl && (
          <Button asChild size="lg" className="self-start">
            <a href={installUrl}>
              Choose repositories on GitHub <ArrowUpRight aria-hidden />
            </a>
          </Button>
        )}
      </>
    );
  }
  const shown = choices.filter((one) => fullName(one).toLowerCase().includes(search.trim().toLowerCase()));
  return (
    <>
      {choices.length > FEW && (
        <Field label="Search" type="search" value={search} onChange={(event) => setSearch(event.target.value)} />
      )}
      <fieldset disabled={isBusy} className="max-h-80 divide-y divide-zinc-200 overflow-y-auto rounded-xl ring-1 ring-black/[0.1]">
        <legend className="sr-only">Repositories to review</legend>
        {shown.map((repository) => (
          <label
            key={fullName(repository)}
            className="flex min-h-11 cursor-pointer items-center gap-3 px-3.5 py-2.5 text-sm transition-colors hover:bg-zinc-50"
          >
            <input
              type="checkbox"
              checked={isSelected(repository)}
              onChange={(event) => onSelect(repository, event.target.checked)}
              className="size-4 shrink-0 accent-orange-600"
            />
            <span className="min-w-0 break-all">{fullName(repository)}</span>
          </label>
        ))}
        {shown.length === 0 && <p className="px-3.5 py-2.5 text-sm text-zinc-600">No repository has this name.</p>}
      </fieldset>
      {/* The disclosure comes before the button, so it can be read before connecting (NFR-SEC-006). */}
      {disclosure}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button size="lg" disabled={selected === 0 || isBusy} onClick={onConnect}>
          {selected === 0 ? 'Choose a repository' : `Review ${selected === 1 ? 'this repository' : `these ${selected} repositories`}`}
        </Button>
        {installUrl && (
          <a
            href={installUrl}
            className="flex items-center gap-1 text-sm text-zinc-600 underline decoration-zinc-300 underline-offset-4 hover:text-zinc-900"
          >
            Is one missing? Add it on GitHub <ArrowUpRight aria-hidden className="size-3.5" />
          </a>
        )}
      </div>
    </>
  );
}
