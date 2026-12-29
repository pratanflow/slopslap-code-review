'use client';

import { type FormEvent, useCallback, useEffect, useState } from 'react';
import InlineAlert from '@/components/kokonutui/inline-alert';
import { Section } from '@/components/settings-panel';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { useAction } from '@/hooks/use-action';
import { addOperator, fetchOperators, type Operator, removeOperator } from '@/lib/machine';

export function OperatorSettings({ apiUrl }: { apiUrl: string }) {
  const [operators, setOperators] = useState<Operator[]>();
  const { run, isBusy, failure } = useAction();
  const load = useCallback(async () => setOperators(await fetchOperators(apiUrl)), [apiUrl]);
  useEffect(() => run(load), [load]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const login = String(new FormData(form).get('login')).trim().replace(/^@/, '');
    run(async () => {
      await addOperator(apiUrl, login);
      form.reset();
      await load();
    });
  }

  return (
    <Section
      title="Operators"
      description="They can change the AI and everything in these settings. Who sees which repository is still decided on GitHub."
    >
      <OperatorList
        operators={operators ?? []}
        isBusy={isBusy}
        onRemove={(githubId) =>
          run(async () => {
            await removeOperator(apiUrl, githubId);
            await load();
          })
        }
      />
      <form onSubmit={handleSubmit} className="flex flex-wrap items-end gap-3">
        <Field className="w-full sm:w-64" label="Add somebody" name="login" placeholder="GitHub username" required disabled={isBusy} />
        <Button type="submit" className="h-10" variant="outline" disabled={isBusy}>
          Add
        </Button>
      </form>
      {failure && <InlineAlert role="alert" tone="error" title={failure} />}
    </Section>
  );
}

interface ListProps {
  operators: Operator[];
  isBusy: boolean;
  onRemove: (githubId: string) => void;
}

export function OperatorList({ operators, isBusy, onRemove }: ListProps) {
  return (
    <ul className="flex flex-col divide-y divide-zinc-200">
      {operators.map(({ githubId, name, isYou, canRemove }) => (
        <li key={githubId} className="flex min-h-11 items-center justify-between gap-4 text-sm">
          <span>
            {name ?? `GitHub user ${githubId}`}
            {isYou && <span className="text-zinc-600"> (you)</span>}
          </span>
          {canRemove && (
            <Button size="sm" variant="ghost" disabled={isBusy} onClick={() => onRemove(githubId)} aria-label={`Remove ${name}`}>
              Remove
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}
