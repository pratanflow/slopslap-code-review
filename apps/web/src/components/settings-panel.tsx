'use client';

import { LoaderCircle } from 'lucide-react';
import { type ReactNode, useCallback } from 'react';
import { BackupSettings } from '@/components/backup-settings';
import { DomainSettings } from '@/components/domain-settings';
import { Panel } from '@/components/kokonutui/ai-test-results';
import InlineAlert from '@/components/kokonutui/inline-alert';
import { LoadStatus } from '@/components/load-status';
import { OperatorSettings } from '@/components/operator-settings';
import { SystemSettings } from '@/components/system-settings';
import { usePolled } from '@/hooks/use-polled';
import { describeTaskFailure, fetchMachine, type Machine, type MachineTask, type TaskKind } from '@/lib/machine';
import { AccessError } from '@/lib/request';

export const isWorking = ({ task }: Machine) => task?.status === 'running';

/** Changes the machine and the operators (FR-SETUP-006). */
export function SettingsPanel({ apiUrl }: { apiUrl: string }) {
  const load = useCallback(() => fetchMachine(apiUrl), [apiUrl]);
  const { data, error, refresh } = usePolled(load, isWorking, 10_000);
  // Some tasks start the API again, so it is away for a moment.
  const isExpected = data !== undefined && isWorking(data) && !(error instanceof AccessError);
  const status = (
    <LoadStatus apiUrl={apiUrl} subject="the settings" isLoaded={data !== undefined} error={isExpected ? undefined : error} />
  );
  if (!data) return status;
  return (
    <div className="flex flex-col gap-5">
      {status}
      {data.isManaged ? (
        <>
          <DomainSettings apiUrl={apiUrl} machine={data} onChanged={refresh} />
          <BackupSettings apiUrl={apiUrl} machine={data} onChanged={refresh} />
        </>
      ) : (
        <InlineAlert tone="neutral" title="This server is not managed here">
          Slopslap can only change a machine on which the installer set it up. If it did, the worker does not run.
        </InlineAlert>
      )}
      <OperatorSettings apiUrl={apiUrl} />
      {data.isManaged && <SystemSettings apiUrl={apiUrl} machine={data} onChanged={refresh} />}
    </div>
  );
}

interface SectionProps {
  title: string;
  description: ReactNode;
  children: ReactNode;
}

export function Section({ title, description, children }: SectionProps) {
  return (
    <Panel className="p-5">
      <section aria-label={title}>
        <h2 className="font-medium">{title}</h2>
        <p className="mt-1 text-sm text-zinc-600">{description}</p>
        <div className="mt-4 flex flex-col gap-4">{children}</div>
      </section>
    </Panel>
  );
}

/** What became of the last task, if it is one of this section. */
export function TaskNote({ task, kind, running }: { task: MachineTask | null; kind: TaskKind; running: string }) {
  if (task?.kind !== kind || task.status === 'finished') return null;
  if (task.status === 'running') {
    return (
      <p role="status" className="flex items-center gap-2 text-sm text-zinc-600">
        <LoaderCircle aria-hidden className="size-4 shrink-0 animate-spin motion-reduce:animate-none" /> {running}
      </p>
    );
  }
  return (
    <InlineAlert role="alert" tone="error" title={describeTaskFailure(task.step)}>
      {task.detail && <span className="break-words">The certificate authority says: {task.detail}</span>}
    </InlineAlert>
  );
}
