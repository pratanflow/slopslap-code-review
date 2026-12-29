'use client';

import { ArrowUpRight } from 'lucide-react';
import Link from 'next/link';
import { type FormEvent, type ReactNode, useCallback, useEffect, useState } from 'react';
import { AiChoice } from '@/components/ai-choice';
import AiPlan, { type PlanStep } from '@/components/kokonutui/ai-plan';
import InlineAlert from '@/components/kokonutui/inline-alert';
import Loader from '@/components/kokonutui/loader';
import { SignInButton } from '@/components/sign-in-button';
import { SiteHeader } from '@/components/site-header';
import { Button } from '@/components/ui/button';
import { Field, TextField } from '@/components/ui/field';
import { useAction } from '@/hooks/use-action';
import { describeError } from '@/lib/request';
import { fetchUser, type SignedInUser } from '@/lib/session';
import {
  becomeOperator,
  currentStep,
  describeAppProblem,
  describeGitHubApp,
  enterCode,
  enterGitHubApp,
  fetchAiSettings,
  fetchSetupPatiently,
  forgetGitHubApp,
  type SetupStatus,
  type SetupStep,
} from '@/lib/setup';

const STEPS: (PlanStep & { id: SetupStep })[] = [
  { id: 'code', title: 'Prove that this is your server' },
  { id: 'github', title: 'Connect GitHub', detail: 'Creates a GitHub App that only you control.' },
  { id: 'operator', title: 'Become the operator', detail: 'Sign in with your GitHub account.' },
  { id: 'ai', title: 'Choose the AI', detail: 'Use Claude Code or Codex from this machine, or OpenRouter.' },
  { id: 'done', title: 'Choose repositories', detail: 'Then Slopslap reviews their pull requests.' },
];

interface Props {
  apiUrl: string;
  /** Why the GitHub App could not be connected. */
  appProblem?: string;
  signInFailed: boolean;
}

export function SetupPanel({ apiUrl, appProblem, signInFailed }: Props) {
  const [state, setState] = useState<{ setup: SetupStatus; user: SignedInUser | null }>();
  const [failure, setFailure] = useState('');

  const refresh = useCallback(async () => {
    try {
      const setup = await fetchSetupPatiently(apiUrl);
      // Nobody can sign in before the App is connected.
      const user = setup.hasGitHubApp ? await fetchUser(apiUrl) : null;
      if (setup.isGuided) setState({ setup, user });
      else window.location.replace('/');
      setFailure('');
    } catch (cause) {
      setFailure(describeError(cause));
    }
  }, [apiUrl]);
  useEffect(() => void refresh(), [refresh]);

  return (
    <>
      <SiteHeader apiUrl={apiUrl} user={state?.user} />
      <main className="mx-auto w-full max-w-2xl px-4 pt-8 pb-20">
        <h1 className="text-3xl font-semibold tracking-tight">Set up Slopslap</h1>
        <p className="mt-1 mb-6 text-zinc-600">Five steps, about five minutes. You can close this page and continue later.</p>
        {failure && (
          <InlineAlert
            role="alert"
            tone="error"
            title={failure}
            className="mb-6"
            actions={<Button onClick={() => void refresh()}>Try again</Button>}
          />
        )}
        {state ? (
          <SetupSteps {...state} apiUrl={apiUrl} appProblem={appProblem} signInFailed={signInFailed} onChange={refresh} />
        ) : (
          !failure && <Loader size="sm" title="Asking Slopslap…" className="min-h-80" />
        )}
      </main>
    </>
  );
}

interface StepsProps extends Props {
  setup: SetupStatus;
  user: SignedInUser | null;
  onChange: () => Promise<void>;
}

export function SetupSteps({ apiUrl, setup, user, appProblem, signInFailed, onChange }: StepsProps) {
  const step = currentStep(setup);
  // The sign-in ends at this page again, without the reason of an earlier problem.
  const returnUrl = () => `${window.location.origin}/setup`;
  const contents: Record<SetupStep, () => ReactNode> = {
    code: () => <CodeStep apiUrl={apiUrl} onDone={onChange} />,
    github: () => <GitHubStep apiUrl={apiUrl} problem={appProblem} onDone={onChange} />,
    operator: () => (
      <OperatorStep apiUrl={apiUrl} user={user} signInFailed={signInFailed} returnUrl={returnUrl} onDone={onChange} />
    ),
    ai: () => {
      if (!user) {
        return (
          <Actions text="Sign in as the operator to continue.">
            <SignInButton apiUrl={apiUrl} getReturnUrl={returnUrl} />
          </Actions>
        );
      }
      if (!user.isOperator) return <p className="text-sm text-zinc-600">The operator has not finished this step yet.</p>;
      return <AiChoice apiUrl={apiUrl} onChosen={onChange} />;
    },
    done: () => <DoneStep apiUrl={apiUrl} isOperator={user?.isOperator ?? false} />,
  };
  return (
    <AiPlan steps={STEPS} current={STEPS.findIndex(({ id }) => id === step)}>
      {contents[step]()}
    </AiPlan>
  );
}

function Actions({ text, children }: { text: ReactNode; children: ReactNode }) {
  return (
    <>
      <p className="mb-4 text-sm text-zinc-600">{text}</p>
      {children}
    </>
  );
}

function Failure({ message }: { message?: string }) {
  return message ? <InlineAlert role="alert" tone="error" title={message} className="mt-4" /> : null;
}

function CodeStep({ apiUrl, onDone }: { apiUrl: string; onDone: () => Promise<void> }) {
  const { run, isBusy, failure } = useAction();
  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = String(new FormData(event.currentTarget).get('code'));
    run(async () => {
      await enterCode(apiUrl, code);
      await onDone();
    });
  }
  return (
    <form onSubmit={handleSubmit}>
      <Field
        label="Setup code"
        name="code"
        required
        disabled={isBusy}
        hint={
          <>
            Run <code>slopslap setup-code</code> in a terminal on the server, and paste the code that it prints. Without the
            installer, it is the value of <code>SETUP_CODE</code>. It keeps strangers from taking over a new installation.
          </>
        }
      />
      <Button type="submit" className="mt-4" disabled={isBusy}>
        Continue
      </Button>
      <Failure message={failure} />
    </form>
  );
}

function GitHubStep({ apiUrl, problem, onDone }: { apiUrl: string; problem?: string; onDone: () => Promise<void> }) {
  const { run, isBusy, failure } = useAction();
  const canReceiveWebhooks = apiUrl.startsWith('https:');

  function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    run(async () => {
      const organization = String(values.get('organization')).trim();
      const { page, manifest } = await describeGitHubApp(apiUrl, organization, values.has('receivesWebhooks'));
      openGitHub(page, manifest);
    });
  }

  function handleEnter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
    run(async () => {
      await enterGitHubApp(apiUrl, values);
      await onDone();
    });
  }

  return (
    <>
      {problem && <InlineAlert role="alert" tone="error" title={describeAppProblem(problem)} className="mb-4" />}
      <form onSubmit={handleCreate}>
        <p className="mb-4 text-sm text-zinc-600">
          Slopslap reads pull requests and writes comments through a GitHub App of your own. GitHub shows its name, and
          you confirm it there once. The keys go straight to this server.
        </p>
        <Field
          label="Organization (optional)"
          name="organization"
          placeholder="my-team"
          disabled={isBusy}
          hint="Only this account can install the App. Leave it empty to use your own account."
        />
        {canReceiveWebhooks && (
          <label className="mt-4 flex items-start gap-2 text-sm">
            <input type="checkbox" name="receivesWebhooks" defaultChecked className="mt-0.5 size-4 accent-orange-600" />
            GitHub can reach {apiUrl} from the internet, so it can report changes at once.
          </label>
        )}
        <Button type="submit" className="mt-4" disabled={isBusy}>
          Create the App on GitHub <ArrowUpRight aria-hidden />
        </Button>
      </form>
      <Failure message={failure} />
      <details className="mt-6 rounded-xl bg-zinc-50 p-4">
        <summary className="cursor-pointer text-sm font-medium">I have a GitHub App already</summary>
        <form onSubmit={handleEnter} className="mt-4 space-y-4">
          <p className="text-sm text-zinc-600">
            Its callback URL must be <code className="break-all">{apiUrl}/api/auth/callback/github</code>.
          </p>
          <Field label="App ID" name="appId" inputMode="numeric" required disabled={isBusy} />
          <Field label="Client secret" name="clientSecret" type="password" required disabled={isBusy} />
          <TextField
            label="Private key"
            name="privateKey"
            required
            disabled={isBusy}
            placeholder="-----BEGIN RSA PRIVATE KEY-----"
            hint="The whole content of the .pem file."
          />
          <Field
            label="Webhook secret (optional)"
            name="webhookSecret"
            type="password"
            disabled={isBusy}
            hint="Leave it empty if the App sends no webhooks."
          />
          <Button type="submit" variant="outline" disabled={isBusy}>
            Use this App
          </Button>
        </form>
      </details>
    </>
  );
}

/** GitHub only takes the description of an App from a form. */
function openGitHub(page: string, manifest: string): void {
  const form = document.createElement('form');
  form.method = 'post';
  form.action = page;
  const input = document.createElement('input');
  input.type = 'hidden';
  input.name = 'manifest';
  input.value = manifest;
  form.append(input);
  document.body.append(form);
  form.submit();
}

interface OperatorProps {
  apiUrl: string;
  user: SignedInUser | null;
  signInFailed: boolean;
  returnUrl: () => string;
  onDone: () => Promise<void>;
}

function OperatorStep({ apiUrl, user, signInFailed, returnUrl, onDone }: OperatorProps) {
  const { run, isBusy, failure } = useAction();
  if (!user) {
    return (
      <>
        <Actions text="The operator chooses the AI and sees how Slopslap runs. This gives no access to repositories: everybody only sees those that GitHub lets them see.">
          <SignInButton apiUrl={apiUrl} getReturnUrl={returnUrl} />
        </Actions>
        {signInFailed && (
          <InlineAlert role="alert" tone="error" title="Sign-in did not complete" className="mt-4">
            Try again. If it keeps failing, the client secret or the callback URL of the App may be wrong.
          </InlineAlert>
        )}
        <Button
          variant="link"
          className="mt-4 flex h-auto p-0 text-zinc-600"
          disabled={isBusy}
          onClick={() =>
            run(async () => {
              await forgetGitHubApp(apiUrl);
              await onDone();
            })
          }
        >
          Use another GitHub App
        </Button>
        <Failure message={failure} />
      </>
    );
  }
  return (
    <>
      <Actions text={`You are signed in as ${user.name}. Only one person can take this step.`}>
        <Button
          disabled={isBusy}
          onClick={() =>
            run(async () => {
              await becomeOperator(apiUrl);
              await onDone();
            })
          }
        >
          Make me the operator
        </Button>
      </Actions>
      <Failure message={failure} />
    </>
  );
}

function DoneStep({ apiUrl, isOperator }: { apiUrl: string; isOperator: boolean }) {
  const [installUrl, setInstallUrl] = useState<string | null>(null);
  useEffect(() => {
    // Without the address, the way to the repositories still works.
    if (isOperator) fetchAiSettings(apiUrl).then((ai) => setInstallUrl(ai.installUrl), () => {});
  }, [apiUrl, isOperator]);
  return (
    <Actions text="Slopslap is ready. Tell GitHub which repositories the App may read, and then connect them in Slopslap. Reviews start only for connected repositories.">
      <div className="flex flex-wrap gap-2">
        {installUrl && (
          <Button asChild>
            <a href={installUrl}>
              Choose repositories on GitHub <ArrowUpRight aria-hidden />
            </a>
          </Button>
        )}
        <Button asChild variant="outline">
          <Link href="/">Open Slopslap</Link>
        </Button>
      </div>
    </Actions>
  );
}
