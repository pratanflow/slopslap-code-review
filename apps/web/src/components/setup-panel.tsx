'use client';

import { ArrowUpRight } from 'lucide-react';
import { type ClipboardEvent, type FormEvent, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { CodeBlock } from '@/components/affectui/code-block';
import { AiChoice, nameModel } from '@/components/ai-choice';
import AiPlan, { type PlanStep } from '@/components/kokonutui/ai-plan';
import InlineAlert from '@/components/kokonutui/inline-alert';
import Loader from '@/components/kokonutui/loader';
import { RepositoryPicker } from '@/components/repository-picker';
import { SignInButton } from '@/components/sign-in-button';
import { SiteHeader } from '@/components/site-header';
import { Button } from '@/components/ui/button';
import { Field, TextField } from '@/components/ui/field';
import { Fold } from '@/components/ui/fold';
import { useAction } from '@/hooks/use-action';
import { describeError } from '@/lib/request';
import { fetchUser, type SignedInUser, startSignIn } from '@/lib/session';
import {
  AI_NAMES,
  type AiSettings,
  becomeOperator,
  currentStep,
  describeAppProblem,
  describeGitHubApp,
  enterCode,
  enterGitHubApp,
  fetchAiSettings,
  fetchSetupPatiently,
  forgetGitHubApp,
  readSetupCode,
  type SetupStatus,
  type SetupStep,
} from '@/lib/setup';

/** What people see as one step can need several from Slopslap. */
const POSITIONS: Record<SetupStep, number> = { code: 0, github: 0, operator: 0, ai: 1, done: 2 };

/** Each step says what to do now, or what came out of it. */
function describeSteps(step: SetupStep, user: SignedInUser | null, ai?: AiSettings): PlanStep[] {
  const titles: Partial<Record<SetupStep, string>> = { code: 'Confirm that this is your server', operator: 'Sign in' };
  return [
    {
      id: 'github',
      title: titles[step] ?? 'Connect GitHub',
      detail: user ? `Signed in as ${user.name}` : 'The GitHub App is ready.',
    },
    { id: 'ai', title: 'Choose the AI', detail: step === 'done' ? describeAi(user, ai) : 'Claude Code, Codex, or OpenRouter.' },
    { id: 'repositories', title: 'Choose repositories', detail: 'Slopslap then reviews their pull requests.' },
  ];
}

/** Only an operator may know the model. */
function describeAi(user: SignedInUser | null, ai?: AiSettings): string {
  if (ai?.chosen) return `${AI_NAMES[ai.chosen.reviewAi]} · ${nameModel(ai, ai.chosen)}`;
  return user?.reviewAi ? AI_NAMES[user.reviewAi] : 'The operator has chosen one.';
}

interface Props {
  apiUrl: string;
  /** Why the GitHub App could not be connected. */
  appProblem?: string;
  signInFailed: boolean;
  /** GitHub has just created the App, so the sign-in follows without another click. */
  isConnected?: boolean;
}

/** The sign-in ends at this page again, without the reason of an earlier problem. */
const returnUrl = () => `${window.location.origin}/setup`;

export function SetupPanel({ apiUrl, appProblem, signInFailed, isConnected = false }: Props) {
  const [state, setState] = useState<{ setup: SetupStatus; user: SignedInUser | null; ai?: AiSettings }>();
  const [failure, setFailure] = useState('');
  const [codeProblem, setCodeProblem] = useState('');

  const refresh = useCallback(async () => {
    try {
      const setup = await fetchSetupPatiently(apiUrl);
      // Nobody can sign in before the App is connected.
      const user = setup.hasGitHubApp ? await fetchUser(apiUrl) : null;
      // Without the name of the model, everything else still works.
      const ai = setup.hasAi && user?.isOperator ? await fetchAiSettings(apiUrl).catch(() => undefined) : undefined;
      if (setup.isGuided) setState({ setup, user, ai });
      else window.location.replace('/');
      setFailure('');
    } catch (cause) {
      setFailure(describeError(cause));
    }
  }, [apiUrl]);
  useEffect(() => {
    async function start() {
      const { hash } = window.location;
      // Neither the code nor the reason for coming here may stay in the address, where a reload would repeat them.
      window.history.replaceState(null, '', '/setup');
      if (hash.startsWith('#code=')) {
        await enterCode(apiUrl, readSetupCode(hash)).catch((cause) => setCodeProblem(describeError(cause)));
      }
      await refresh();
    }
    void start();
  }, [apiUrl, refresh]);

  return (
    <>
      <SiteHeader apiUrl={apiUrl} user={state?.user} />
      <main className="mx-auto w-full max-w-2xl px-4 pt-10 pb-20">
        <h1 className="text-2xl font-semibold tracking-tight">Set up Slopslap</h1>
        <p className="mt-1 mb-6 text-sm text-zinc-600">Three steps. You can close this page and continue later.</p>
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
          <SetupSteps
            {...state}
            apiUrl={apiUrl}
            appProblem={appProblem}
            codeProblem={codeProblem}
            signInFailed={signInFailed}
            isConnected={isConnected}
            onChange={refresh}
          />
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
  /** Set after an operator has chosen the AI. */
  ai?: AiSettings;
  codeProblem?: string;
  onChange: () => Promise<void>;
}

export function SetupSteps({ apiUrl, setup, user, ai, appProblem, codeProblem, signInFailed, isConnected = false, onChange }: StepsProps) {
  const step = currentStep(setup);
  const contents: Record<SetupStep, () => ReactNode> = {
    code: () => <CodeStep apiUrl={apiUrl} problem={codeProblem} onDone={onChange} />,
    github: () => <GitHubStep apiUrl={apiUrl} problem={appProblem} onDone={onChange} />,
    operator: () => (
      <OperatorStep
        apiUrl={apiUrl}
        user={user}
        signInFailed={signInFailed}
        // A failure must not start the same again.
        isAutomatic={isConnected && !signInFailed}
        onDone={onChange}
      />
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
    done: () =>
      user ? (
        <RepositoryPicker
          apiUrl={apiUrl}
          isOperator={user.isOperator}
          isFirst
          connected={[]}
          hasAgreed={user.isOperator}
          onConnected={() => window.location.assign('/')}
        />
      ) : (
        <SignInButton apiUrl={apiUrl} getReturnUrl={() => window.location.origin} />
      ),
  };
  return (
    <AiPlan steps={describeSteps(step, user, ai)} current={POSITIONS[step]}>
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

/** The setup link of the terminal brings the code along. This page is for everybody who came another way. */
function CodeStep({ apiUrl, problem, onDone }: { apiUrl: string; problem?: string; onDone: () => Promise<void> }) {
  const { run, isBusy, failure } = useAction();
  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = readSetupCode(String(new FormData(event.currentTarget).get('code')));
    run(async () => {
      await enterCode(apiUrl, code);
      await onDone();
    });
  }
  /** A whole link needs no more clicks. */
  function handlePaste({ clipboardData, currentTarget }: ClipboardEvent<HTMLInputElement>) {
    if (!clipboardData.getData('text').includes('#code=')) return;
    // The field has the text only after this event.
    setTimeout(() => currentTarget.form?.requestSubmit());
  }
  return (
    <form onSubmit={handleSubmit}>
      <p className="mb-3 text-sm text-zinc-600">
        Run this on the server. It opens this page again and confirms it, so you do not have to enter anything.
      </p>
      <CodeBlock code="slopslap setup-link" filename="Terminal" />
      <Field
        className="mt-5"
        label="No browser on the server? Paste the link that the command shows"
        name="code"
        placeholder="http://localhost:4400/setup#code=…"
        required
        disabled={isBusy}
        onPaste={handlePaste}
      />
      <Button type="submit" size="lg" className="mt-4" disabled={isBusy}>
        {isBusy ? 'Checking…' : 'Continue'}
      </Button>
      <Failure message={failure ?? problem} />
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
          GitHub asks you to confirm a new GitHub App. It belongs to you, and lets Slopslap read pull requests and write
          comments.
        </p>
        <Button type="submit" size="lg" disabled={isBusy}>
          Continue with GitHub <ArrowUpRight aria-hidden />
        </Button>
        <Failure message={failure} />
        <Fold title="For an organization" className="mt-5">
          <div className="space-y-4">
            <Field
              label="Organization"
              name="organization"
              placeholder="my-team"
              disabled={isBusy}
              hint="The App then belongs to this organization. Leave it empty to use your own account."
            />
            {canReceiveWebhooks && (
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" name="receivesWebhooks" defaultChecked className="mt-0.5 size-4 accent-orange-600" />
                GitHub can reach {apiUrl} from the internet, so it can report changes at once.
              </label>
            )}
          </div>
        </Fold>
      </form>
      <Fold title="I have a GitHub App already" className="mt-3">
        <form onSubmit={handleEnter} className="space-y-4">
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
      </Fold>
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
  isAutomatic: boolean;
  onDone: () => Promise<void>;
}

/** Whoever has the code and signs in first runs Slopslap. Both follow from the step on GitHub, so nobody has to click. */
function OperatorStep({ apiUrl, user, signInFailed, isAutomatic, onDone }: OperatorProps) {
  const { run, isBusy, failure } = useAction();
  const hasStarted = useRef(false);
  const claim = () =>
    run(async () => {
      await becomeOperator(apiUrl);
      await onDone();
    });
  useEffect(() => {
    if (hasStarted.current || !(user || isAutomatic)) return;
    hasStarted.current = true;
    if (user) claim();
    else run(async () => window.location.assign(await startSignIn(apiUrl, returnUrl())));
    // Once, when the page opens.
  }, []);

  if (user) {
    return failure ? (
      <>
        <Failure message={failure} />
        <Button size="lg" className="mt-4" disabled={isBusy} onClick={claim}>
          Try again
        </Button>
      </>
    ) : (
      <Loader size="sm" title={`Welcome, ${user.name}`} className="min-h-32" />
    );
  }
  if (isAutomatic && !failure) return <Loader size="sm" title="Signing in with GitHub…" className="min-h-32" />;
  return (
    <>
      <Actions text="The App is ready. Sign in with the GitHub account that will run Slopslap.">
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
