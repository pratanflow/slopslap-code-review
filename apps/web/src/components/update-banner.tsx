'use client';

import { ArrowUp, Check, Loader2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import InlineAlert from '@/components/kokonutui/inline-alert';
import { Button } from '@/components/ui/button';
import { useAction } from '@/hooks/use-action';
import { usePolled } from '@/hooks/use-polled';
import {
  describeUpdateFailure,
  fetchSoftwareUpdate,
  type SoftwareUpdate,
  startUpdate,
  STEPS,
  type UpdateStep,
} from '@/lib/software-update';

const isRunning = ({ progress }: SoftwareUpdate) => progress?.status === 'running';

/** Tells operators about a new release, and updates Slopslap (FR-SETUP-005). */
export function UpdateBanner({ apiUrl }: { apiUrl: string }) {
  const load = useCallback(() => fetchSoftwareUpdate(apiUrl), [apiUrl]);
  // The API is away for a moment during an update, so an error is no news. The last answer stays.
  const { data, refresh } = usePolled(load, isRunning);
  const { isBusy, failure, run } = useAction();
  const [hasSeenUpdate, setHasSeenUpdate] = useState(false);
  useEffect(() => {
    if (data && isRunning(data)) setHasSeenUpdate(true);
  }, [data]);
  if (!data) return null;
  return (
    <UpdateNotice
      update={data}
      hasSeenUpdate={hasSeenUpdate}
      isBusy={isBusy}
      failure={failure}
      onUpdate={() =>
        run(async () => {
          await startUpdate(apiUrl);
          refresh();
        })
      }
    />
  );
}

interface NoticeProps {
  update: SoftwareUpdate;
  /** The update ran while this page was open, so the page is still the one of the previous version. */
  hasSeenUpdate: boolean;
  isBusy: boolean;
  failure?: string;
  onUpdate: () => void;
}

export function UpdateNotice({ update: { release, progress }, hasSeenUpdate, isBusy, failure, onUpdate }: NoticeProps) {
  if (progress?.status === 'running') {
    return (
      <InlineAlert role="status" tone="neutral" icon={ArrowUp} title="Updating Slopslap" className="mt-3">
        This takes a few minutes. The dashboard is away for a moment near the end. You can close this page.
        <Steps current={progress.step} />
      </InlineAlert>
    );
  }
  if (progress?.status === 'finished' && hasSeenUpdate) {
    const reload = <Button onClick={() => window.location.reload()}>Reload the page</Button>;
    return (
      <InlineAlert
        role="status"
        tone="neutral"
        icon={Check}
        title="Slopslap was updated"
        className="mt-3"
        actions={reload}
      />
    );
  }
  if (!release) return null;
  const hasFailed = progress?.status === 'failed';
  const needsTerminal = hasFailed && progress.step === 'terminal';
  return (
    <InlineAlert
      role={hasFailed ? 'alert' : 'status'}
      tone={hasFailed ? 'warning' : 'neutral'}
      icon={hasFailed ? undefined : ArrowUp}
      title={hasFailed ? 'Slopslap was not updated' : `A new version is available: ${release.name}`}
      className="mt-3"
      actions={
        <>
          <Button disabled={isBusy} onClick={onUpdate}>
            {hasFailed ? 'Try again' : 'Update now'}
          </Button>
          {failure && (
            <p role="alert" className="text-sm text-rose-700">
              {failure}
            </p>
          )}
        </>
      }
    >
      {hasFailed && (
        <p>
          {describeUpdateFailure(progress.step)}{' '}
          {needsTerminal ? (
            <>
              Run <code className="font-mono text-[12.5px]">slopslap update</code> on the machine of Slopslap.
            </>
          ) : (
            <>
              The previous version is still in use. The file{' '}
              <code className="font-mono text-[12.5px]">~/.slopslap/update/output</code> has the details.
            </>
          )}
        </p>
      )}
      {release.notes && (
        <details>
          <summary className="cursor-pointer rounded outline-none hover:text-zinc-900 focus-visible:ring-2 focus-visible:ring-zinc-400">
            What is new
          </summary>
          <p className="mt-2 max-h-64 overflow-y-auto break-words whitespace-pre-line">{release.notes}</p>
        </details>
      )}
    </InlineAlert>
  );
}

function Steps({ current }: { current: UpdateStep | null }) {
  const position = STEPS.findIndex(({ step }) => step === current);
  return (
    <ol className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
      {STEPS.map(({ step, label }, index) => (
        <li
          key={step}
          aria-current={index === position ? 'step' : undefined}
          className={index === position ? 'flex items-center gap-1.5 font-medium text-zinc-900' : 'flex items-center gap-1.5'}
        >
          {index < position && <Check aria-hidden className="size-3.5" />}
          {index === position && <Loader2 aria-hidden className="size-3.5 animate-spin motion-reduce:animate-none" />}
          {label}
          {index < position && <span className="sr-only">(done)</span>}
        </li>
      ))}
    </ol>
  );
}
