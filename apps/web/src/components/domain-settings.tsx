'use client';

import { ArrowUpRight, Check, Copy } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { StatusMark } from '@/components/kokonutui/ai-test-results';
import InlineAlert from '@/components/kokonutui/inline-alert';
import { isWorking, Section, TaskNote } from '@/components/settings-panel';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Fold } from '@/components/ui/fold';
import { useAction } from '@/hooks/use-action';
import { changeDomain, fetchAppPage, type Machine, readDomain } from '@/lib/machine';
import { RequestError } from '@/lib/request';

interface Props {
  apiUrl: string;
  machine: Machine;
  onChanged: () => void;
}

const RUNNING = {
  certificate: 'Asking for a certificate. This takes up to two minutes.',
  start: 'Starting again. This page may not answer for a moment, and a busy worker first finishes its reviews.',
};

export function DomainSettings({ apiUrl, machine, onChanged }: Props) {
  const { domain, callbackUrl, task, localUrl } = machine;
  const { run, isBusy, failure } = useAction();
  const [appPage, setAppPage] = useState('https://github.com/settings/apps');
  // Whoever is signed in at the domain has already told GitHub about it.
  const [isAtDomain, setIsAtDomain] = useState(false);
  useEffect(() => setIsAtDomain(window.location.host === domain), [domain]);
  useEffect(() => {
    if (domain && !isAtDomain) fetchAppPage(apiUrl).then(setAppPage, () => {});
  }, [apiUrl, domain, isAtDomain]);
  const isLocked = isBusy || isWorking(machine);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = String(new FormData(event.currentTarget).get('domain'));
    run(async () => {
      const name = readDomain(text);
      if (!name) throw new RequestError('This is not a domain. Write it like slopslap.example.com.');
      await changeDomain(apiUrl, name);
      onChanged();
    });
  }
  const remove = () =>
    run(async () => {
      await changeDomain(apiUrl, null);
      onChanged();
    });

  const form = (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <Field
        label="Domain"
        name="domain"
        placeholder="slopslap.example.com"
        required
        disabled={isLocked}
        inputMode="url"
        autoCapitalize="none"
        spellCheck={false}
        defaultValue={task?.kind === 'domain' ? (task.domain ?? '') : ''}
      />
      <Button type="submit" className="self-start" disabled={isLocked}>
        Use this domain
      </Button>
    </form>
  );

  return (
    <Section
      title="Domain"
      description="Open Slopslap from anywhere. It gets a certificate for HTTPS by itself, and renews it."
    >
      {domain ? (
        <>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <StatusMark tone="pass" />
            <a className="font-medium underline underline-offset-4" href={`https://${domain}`}>
              {domain}
            </a>
            <span className="text-zinc-600">{localUrl} still works on the machine itself.</span>
          </p>
          {!isAtDomain && callbackUrl && <GitHubStep domain={domain} url={callbackUrl} appPage={appPage} />}
        </>
      ) : (
        <>
          <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-sm text-zinc-700">
            <li>At your domain provider, add an A record that points to the public IP address of this machine.</li>
            <li>Let the internet reach ports 80 and 443 of this machine, in its firewall and in your router.</li>
            <li>Enter the domain here. Nothing changes if it does not work.</li>
          </ol>
          {form}
          <p className="text-[13px] text-zinc-600">
            At home and in WSL, the internet usually cannot reach a machine. Once it works, anybody can open the sign-in page, but
            only sees what GitHub allows them to see.
          </p>
        </>
      )}
      <TaskNote
        task={task}
        kind="domain"
        running={task?.step === 'certificate' || task?.step === 'start' ? RUNNING[task.step] : 'Checking the machine…'}
      />
      {failure && <InlineAlert role="alert" tone="error" title={failure} />}
      {domain && (
        <Fold title="Change or remove the domain">
          <div className="flex flex-col gap-4">
            {form}
            <p className="text-zinc-600">Without a domain, Slopslap only opens on the machine itself, at {localUrl}.</p>
            <Button variant="outline" className="self-start" disabled={isLocked} onClick={remove}>
              Stop using {domain}
            </Button>
          </div>
        </Fold>
      )}
    </Section>
  );
}

/** GitHub only sends people back to addresses that it knows, and it lets nobody but the owner of the App add one. */
function GitHubStep({ domain, url, appPage }: { domain: string; url: string; appPage: string }) {
  const [isCopied, setIsCopied] = useState(false);
  return (
    <InlineAlert
      tone="warning"
      title="One step is left: tell GitHub about the domain"
      actions={
        <>
          <Button
            size="sm"
            onClick={() => {
              navigator.clipboard.writeText(url).then(() => setIsCopied(true), () => {});
              window.open(appPage, '_blank', 'noreferrer');
            }}
          >
            {isCopied ? <Check aria-hidden /> : <Copy aria-hidden />} Copy it and open GitHub
          </Button>
          <Button asChild size="sm" variant="outline">
            <a href={`https://${domain}`}>
              Then sign in at {domain} <ArrowUpRight aria-hidden />
            </a>
          </Button>
        </>
      }
    >
      Until then, nobody can sign in there. On the page of your GitHub App, click <b>Add callback URL</b>, paste this
      address, and save. Keep the one that is already there.
      <code className="mt-2 block rounded-lg bg-zinc-100 px-2 py-1 text-xs break-all text-zinc-800">{url}</code>
    </InlineAlert>
  );
}
