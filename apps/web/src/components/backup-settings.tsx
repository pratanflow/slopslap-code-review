'use client';

import { useEffect, useState } from 'react';
import InlineAlert from '@/components/kokonutui/inline-alert';
import { isWorking, Section, TaskNote } from '@/components/settings-panel';
import { Button } from '@/components/ui/button';
import { Fold } from '@/components/ui/fold';
import { useAction } from '@/hooks/use-action';
import { formatSize, listHours, type Machine, scheduleBackup, startTask } from '@/lib/machine';

interface Props {
  apiUrl: string;
  machine: Machine;
  onChanged: () => void;
}

const formatTime = (time: string) => new Date(time).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' });

export function BackupSettings({ apiUrl, machine, onChanged }: Props) {
  const { backups, backupHour, task } = machine;
  const { run, isBusy, failure } = useAction();
  // Only the browser knows the time zone of the reader.
  const [hours, setHours] = useState<ReturnType<typeof listHours>>([]);
  useEffect(() => setHours(listHours()), []);
  const [newest] = backups;
  const act = (action: () => Promise<void>) => run(() => action().then(onChanged));

  return (
    <Section title="Backups" description="Encrypted copies of the database. Each is kept for 14 days.">
      <div className="flex flex-wrap items-end gap-3">
        <label className="block">
          <span className="text-sm font-medium">Save one every day</span>
          <select
            className="mt-1.5 block h-10 w-full rounded-xl border border-zinc-300 bg-white px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 disabled:opacity-60"
            value={backupHour ?? 'never'}
            disabled={isBusy || hours.length === 0}
            onChange={({ target }) =>
              act(() => scheduleBackup(apiUrl, target.value === 'never' ? null : Number(target.value)))
            }
          >
            <option value="never">Never</option>
            {hours.map(({ hour, label }) => (
              <option key={hour} value={hour}>
                At {label}
              </option>
            ))}
          </select>
        </label>
        <Button className="h-10" variant="outline" disabled={isBusy || isWorking(machine)} onClick={() => act(() => startTask(apiUrl, 'backup'))}>
          Back up now
        </Button>
      </div>
      <TaskNote task={task} kind="backup" running="Saving a backup…" />
      {failure && <InlineAlert role="alert" tone="error" title={failure} />}
      {newest ? (
        <Fold title={`${backups.length} saved, the last on ${formatTime(newest.createdAt)}`}>
          <ul className="flex flex-col divide-y divide-zinc-200">
            {backups.map(({ name, size, createdAt }) => (
              <li key={name} className="flex flex-wrap justify-between gap-x-4 py-2">
                <span>{formatTime(createdAt)}</span>
                <span className="text-zinc-600">{formatSize(size)}</span>
                <code className="w-full text-xs break-all text-zinc-600">{name}</code>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-[13px] text-zinc-600">
            They are in <code>~/.slopslap/backups</code>. Copy them to another machine, and keep <code>~/.slopslap/config</code>{' '}
            somewhere else, because nobody can open them without it. To go back to one, run{' '}
            <code>slopslap restore &lt;file&gt;</code> in a terminal.
          </p>
        </Fold>
      ) : (
        <p className="text-sm text-zinc-600">No backup yet.</p>
      )}
    </Section>
  );
}
