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
import type { SettingsSection } from '@/lib/navigation';
import { AccessError } from '@/lib/request';

export const isWorking = ({ task }: Machine) => task?.status === 'running';

interface Props {
  apiUrl: string;
  section: SettingsSection;
}

/** Changes the machine and the operators, one subject at a time (FR-SETUP-006). */
export function SettingsPanel({ apiUrl, section }: Props) {
  const load = useCallback(() => fetchMachine(apiUrl), [apiUrl]);
  const { data, error, refresh } = usePolled(load, isWorking, 10_000);
  // Some tasks start the API again, so it is away for a moment.
  const isExpected = data !== undefined && isWorking(data) && !(error instanceof AccessError);
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
      <p className="mt-1 mb-6 text-sm text-zinc-600">The machine that runs Slopslap, and who may change it.</p>
      <LoadStatus apiUrl={apiUrl} subject="the settings" isLoaded={data !== undefined} error={isExpected ? undefined : error} />
      {data && (
        <div className="mt-6 flex max-w-3xl flex-col gap-5 first:mt-0">
          <OtherTask task={data.task} section={section} />
          <Subject apiUrl={apiUrl} section={section} machine={data} onChanged={refresh} />
        </div>
      )}
    </>
  );
}

function Subject({ apiUrl, section, machine, onChanged }: Props & { machine: Machine; onChanged: () => void }) {
  if (section === 'operators') return <OperatorSettings apiUrl={apiUrl} />;
  if (!machine.isManaged) {
    return (
      <InlineAlert tone="neutral" title="This server is not managed here">
        Slopslap can only change a machine on which the installer set it up. If it did, the worker does not run.
      </InlineAlert>
    );
  }
  const Settings = { domain: DomainSettings, backups: BackupSettings, system: SystemSettings }[section];
  return <Settings apiUrl={apiUrl} machine={machine} onChanged={onChanged} />;
}

const TASKS: Record<TaskKind, { section: SettingsSection; text: string }> = {
  domain: { section: 'domain', text: 'Slopslap is changing the domain.' },
  backup: { section: 'backups', text: 'Slopslap is saving a backup.' },
  restart: { section: 'system', text: 'Slopslap is restarting.' },
  logs: { section: 'system', text: 'Slopslap is reading its logs.' },
};

/** Why the buttons do not work, if the reason is on another page of the settings. */
function OtherTask({ task, section }: { task: MachineTask | null; section: SettingsSection }) {
  if (task?.status !== 'running' || TASKS[task.kind].section === section || section === 'operators') return null;
  return (
    <InlineAlert role="status" tone="neutral" title={TASKS[task.kind].text}>
      You can change something here when it is done.
    </InlineAlert>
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
