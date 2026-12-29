'use client';

import { ArrowUp, Check, LoaderCircle, TriangleAlert } from 'lucide-react';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { Toast, ToastArea } from '@/components/kokonutui/toast';
import { Button } from '@/components/ui/button';
import { Fold } from '@/components/ui/fold';
import { useAction } from '@/hooks/use-action';
import { usePolled } from '@/hooks/use-polled';
import {
  describeUpdateFailure,
  fetchSoftwareUpdate,
  findUpdateNews,
  readClosedNews,
  saveClosedNews,
  type SoftwareUpdate,
  startUpdate,
  STEPS,
  type UpdateNews,
} from '@/lib/software-update';
import { cn } from '@/lib/utils';

const isRunning = ({ progress }: SoftwareUpdate) => progress?.status === 'running';

interface UpdateState {
  update?: SoftwareUpdate;
  news: UpdateNews | null;
  /** Show the toast again after it was closed. */
  onShow: () => void;
}

/** For everybody else, and until it is known who this is. */
const NOTHING: SoftwareUpdate = { version: null, release: null, progress: null };

const UpdateContext = createContext<UpdateState>({ news: null, onShow: () => {} });
export const useUpdate = () => useContext(UpdateContext);

interface ProviderProps {
  apiUrl: string;
  isOperator: boolean;
  children: ReactNode;
}

/** Tells operators about a new release on every page, and updates Slopslap (FR-SETUP-005). */
export function UpdateProvider({ apiUrl, isOperator, children }: ProviderProps) {
  const load = useCallback(async () => (isOperator ? fetchSoftwareUpdate(apiUrl) : NOTHING), [apiUrl, isOperator]);
  // The API is away for a moment during an update, so an error is no news. The last answer stays.
  const { data, refresh } = usePolled(load, isRunning);
  const { isBusy, failure, run } = useAction();
  const [hasSeenUpdate, setHasSeenUpdate] = useState(false);
  // What was closed stays closed on the next page and the next visit, until there is something else to say.
  const [closed, setClosed] = useState<string | null>(null);
  useEffect(() => setClosed(readClosedNews()), []);
  useEffect(() => {
    if (data && isRunning(data)) setHasSeenUpdate(true);
  }, [data]);

  const news = data ? findUpdateNews(data, hasSeenUpdate) : null;
  const close = useCallback((id: string | null) => {
    setClosed(id);
    saveClosedNews(id);
  }, []);
  // The same thing may happen again with the next version, and is news then.
  const isOutdated = data !== undefined && data !== NOTHING && closed !== null && news?.id !== closed;
  useEffect(() => {
    if (isOutdated) close(null);
  }, [isOutdated, close]);
  const onUpdate = () =>
    run(async () => {
      await startUpdate(apiUrl);
      close(null);
      refresh();
    });
  return (
    <UpdateContext value={{ update: data, news, onShow: () => close(null) }}>
      {children}
      <ToastArea>
        {data && news && news.id !== closed && (
          <UpdateToast
            key="update"
            update={data}
            news={news}
            isBusy={isBusy}
            failure={failure}
            onUpdate={() => void onUpdate()}
            onClose={() => close(news.id)}
          />
        )}
      </ToastArea>
    </UpdateContext>
  );
}

interface ToastProps {
  update: SoftwareUpdate;
  news: UpdateNews;
  isBusy: boolean;
  failure?: string;
  onUpdate: () => void;
  onClose: () => void;
}

export function UpdateToast({ update: { release, progress }, news, isBusy, failure, onUpdate, onClose }: ToastProps) {
  if (news.kind === 'running') {
    const position = STEPS.findIndex(({ step }) => step === progress?.step);
    return (
      <Toast
        role="status"
        icon={<LoaderCircle className="size-5 animate-spin text-zinc-500 motion-reduce:animate-none" />}
        title="Updating Slopslap"
        details={
          <p className="mt-1 text-[13px] text-zinc-600">
            This takes a few minutes. You can keep working. The dashboard is away for a moment near the end.
          </p>
        }
        progress={(position + 1) / (STEPS.length + 1)}
        closeLabel="Hide. The update continues"
        onClose={onClose}
      >
        {position < 0 ? 'Waiting to start' : `Step ${position + 1} of ${STEPS.length}: ${STEPS[position]!.label}`}
      </Toast>
    );
  }
  if (news.kind === 'finished') {
    return (
      <Toast
        role="status"
        icon={<Check className="size-5 text-emerald-600" />}
        title="Slopslap was updated"
        actions={<Button onClick={() => window.location.reload()}>Reload the page</Button>}
        closeLabel="Close"
        onClose={onClose}
      >
        This page is still the one of the previous version.
      </Toast>
    );
  }
  const hasFailed = news.kind === 'failed';
  return (
    <Toast
      role={hasFailed ? 'alert' : 'status'}
      icon={
        hasFailed ? (
          <TriangleAlert className="size-5 text-amber-600" />
        ) : (
          <span className="flex size-7 items-center justify-center rounded-full bg-primary text-primary-foreground">
            <ArrowUp className="size-4" />
          </span>
        )
      }
      title={hasFailed ? 'Slopslap was not updated' : 'A new version is available'}
      details={
        release?.notes && (
          <Fold title="What is new" className="mt-1.5">
            <p className="max-h-48 overflow-y-auto text-[13px] break-words whitespace-pre-line text-zinc-600">{release.notes}</p>
          </Fold>
        )
      }
      actions={
        <>
          <Button disabled={isBusy} onClick={onUpdate}>
            {hasFailed ? 'Try again' : 'Update now'}
          </Button>
          <Button variant="ghost" onClick={onClose}>
            Later
          </Button>
          {failure && (
            <p role="alert" className="text-[13px] text-rose-700">
              {failure}
            </p>
          )}
        </>
      }
      closeLabel="Close"
      onClose={onClose}
    >
      {hasFailed ? <Failure step={progress?.step ?? null} /> : release?.name}
    </Toast>
  );
}

function Failure({ step }: { step: NonNullable<SoftwareUpdate['progress']>['step'] }) {
  return (
    <p className="break-words">
      {describeUpdateFailure(step)}{' '}
      {step === 'terminal' ? (
        <>
          Run <code className="font-mono text-xs">slopslap update</code> on the machine of Slopslap.
        </>
      ) : (
        <>
          The previous version is still in use. The file <code className="font-mono text-xs">~/.slopslap/update/output</code>{' '}
          has the details.
        </>
      )}
    </p>
  );
}

const LABELS: Record<UpdateNews['kind'], string> = {
  available: 'Update available',
  running: 'Updating…',
  finished: 'Reload to finish the update',
  failed: 'Update failed',
};

/** Stays in the sidebar, so a closed toast is not lost. */
export function UpdateButton({ onShown }: { onShown?: () => void }) {
  const { news, onShow } = useUpdate();
  if (!news) return null;
  const isWorking = news.kind === 'running';
  const Icon = { available: ArrowUp, running: LoaderCircle, finished: Check, failed: TriangleAlert }[news.kind];
  return (
    <div className="border-t border-zinc-200 p-2.5">
      <button
        type="button"
        onClick={() => {
          onShow();
          onShown?.();
        }}
        className="flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] font-medium outline-none hover:bg-zinc-200/50 focus-visible:ring-2 focus-visible:ring-zinc-400"
      >
        <Icon
          aria-hidden
          className={cn(
            'size-4 shrink-0',
            news.kind === 'failed' ? 'text-amber-600' : 'text-orange-500',
            isWorking && 'animate-spin motion-reduce:animate-none',
          )}
        />
        {LABELS[news.kind]}
      </button>
    </div>
  );
}
