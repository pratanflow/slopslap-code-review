'use client';

import { useEffect, useState } from 'react';
import { StatusMark } from '@/components/kokonutui/ai-test-results';
import InlineAlert from '@/components/kokonutui/inline-alert';
import SmoothTab from '@/components/kokonutui/smooth-tab';
import { isWorking, Section, TaskNote } from '@/components/settings-panel';
import { Button } from '@/components/ui/button';
import { useAction } from '@/hooks/use-action';
import { formatSize, type Machine, startTask } from '@/lib/machine';
import { fetchSoftwareUpdate, type SoftwareUpdate } from '@/lib/software-update';

interface Props {
  apiUrl: string;
  machine: Machine;
  onChanged: () => void;
}

const LOW_DISK_BYTES = 5e9;

export function SystemSettings({ apiUrl, machine, onChanged }: Props) {
  const { task, logs } = machine;
  const { run, isBusy, failure } = useAction();
  const [update, setUpdate] = useState<SoftwareUpdate>();
  useEffect(() => {
    fetchSoftwareUpdate(apiUrl).then(setUpdate, () => {});
  }, [apiUrl, machine.version]);
  const start = (kind: 'restart' | 'logs') => run(() => startTask(apiUrl, kind).then(onChanged));
  const isLocked = isBusy || isWorking(machine);

  return (
    <Section title="System" description="What is installed, and whether it runs.">
      <SystemState machine={machine} release={update && (update.release?.name ?? null)} />
      <div className="flex flex-wrap gap-3">
        <Button variant="outline" disabled={isLocked} onClick={() => start('restart')}>
          Restart
        </Button>
        <Button variant="outline" disabled={isLocked} onClick={() => start('logs')}>
          {logs ? 'Load the newest logs' : 'Show logs'}
        </Button>
      </div>
      <TaskNote task={task} kind="restart" running="Restarting. This page may not answer for a moment, and a busy worker first finishes its reviews." />
      <TaskNote task={task} kind="logs" running="Reading the logs…" />
      {failure && <InlineAlert role="alert" tone="error" title={failure} />}
      {logs && <Logs logs={logs} />}
    </Section>
  );
}

interface StateProps {
  machine: Machine;
  /** The name of a newer version. Null if there is none, and undefined if that is not known. */
  release?: string | null;
}

export function SystemState({ machine, release }: StateProps) {
  const { version, isWorkerRunning, diskFreeBytes } = machine;
  const isDiskLow = diskFreeBytes !== null && diskFreeBytes < LOW_DISK_BYTES;
  const news = release ? `${release} is available, see above` : release === null && 'the newest';
  const rows = [
    { name: 'Version', isGood: true, text: [version, news].filter(Boolean).join(' · ') },
    // This page needs both, so they work if you can read it.
    { name: 'Dashboard, API, and database', isGood: true, text: 'Running' },
    { name: 'Worker, which reviews', isGood: isWorkerRunning, text: isWorkerRunning ? 'Running' : 'Not running. Run "slopslap restart" in a terminal.' },
    ...(diskFreeBytes === null
      ? []
      : [{ name: 'Free space', isGood: !isDiskLow, text: `${formatSize(diskFreeBytes)}${isDiskLow ? '. An update needs more.' : ''}` }]),
  ];
  return (
    <ul className="flex flex-col divide-y divide-zinc-200 text-sm">
      {rows.map(({ name, isGood, text }) => (
        <li key={name} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 py-2.5">
          <StatusMark tone={isGood ? 'pass' : 'fail'} />
          <span className="font-medium">{name}</span>
          <span className="ml-auto text-right break-all text-zinc-600">{text}</span>
        </li>
      ))}
    </ul>
  );
}

function Logs({ logs }: { logs: NonNullable<Machine['logs']> }) {
  const parts = (['worker', 'api', 'proxy'] as const).filter((part) => logs[part].trim());
  const [part, setPart] = useState<string>('worker');
  const [readAt, setReadAt] = useState('');
  useEffect(() => setReadAt(new Date(logs.readAt).toLocaleTimeString('en', { timeStyle: 'short' })), [logs.readAt]);
  const titles = { worker: 'Worker', api: 'API', proxy: 'Domain' };
  return (
    <SmoothTab label="Part" items={parts.map((id) => ({ id, title: titles[id] }))} value={part} onValueChange={setPart}>
      <p className="mb-2 text-[13px] text-zinc-600">The last lines at {readAt}, the newest at the end.</p>
      <pre tabIndex={0} className="max-h-96 overflow-auto rounded-xl bg-zinc-100 p-3 text-xs whitespace-pre-wrap break-all text-zinc-800">
        {logs[part as (typeof parts)[number]]}
      </pre>
    </SmoothTab>
  );
}
