'use client';

import { ArrowUpRight, LoaderCircle } from 'lucide-react';
import { type FormEvent, type ReactNode, useCallback, useEffect, useState } from 'react';
import { AiIcon } from '@/components/ai-icon';
import { Disclosure } from '@/components/data-disclosure';
import { Panel, StatusMark } from '@/components/kokonutui/ai-test-results';
import InlineAlert from '@/components/kokonutui/inline-alert';
import PlatformPicker, { type Platform } from '@/components/kokonutui/platform-picker';
import { LoadStatus } from '@/components/load-status';
import { Button } from '@/components/ui/button';
import { Combobox } from '@/components/ui/combobox';
import { Field } from '@/components/ui/field';
import { Fold } from '@/components/ui/fold';
import { useAction } from '@/hooks/use-action';
import { usePolled } from '@/hooks/use-polled';
import {
  AI_NAMES,
  type AiEntry,
  type AiSettings,
  chooseAi,
  describeCheckFailure,
  fetchAiSettings,
  findAiTools,
  type ReviewAi,
  setUpTool,
  testAi,
  type ToolName,
} from '@/lib/setup';

/** The worker looks every few seconds. After this time it probably does not run. */
const WORKER_ANSWERS_MS = 30_000;

const isWaitingForWorker = ({ isScanning, check }: AiSettings) => isScanning || check?.isFinished === false;
const isActive = (settings: AiSettings) => isWaitingForWorker(settings) || settings.toolSetup?.isFinished === false;

/** Prepares an AI tool, tests a model, and uses it for the reviews (FR-SETUP-003). */
export function AiChoice({ apiUrl, onChosen }: { apiUrl: string; onChosen?: () => Promise<void> }) {
  const load = useCallback(() => fetchAiSettings(apiUrl), [apiUrl]);
  const { data, error, refresh } = usePolled(load, isActive);
  const isWaiting = data !== undefined && isWaitingForWorker(data);
  const [isLate, setIsLate] = useState(false);
  useEffect(() => {
    setIsLate(false);
    if (!isWaiting) return;
    const timer = setTimeout(() => setIsLate(true), WORKER_ANSWERS_MS);
    return () => clearTimeout(timer);
  }, [isWaiting]);
  const isGuided = data?.isGuided;
  const scan = useCallback(() => findAiTools(apiUrl).then(refresh), [apiUrl, refresh]);
  useEffect(() => {
    // The button starts another one if this fails.
    if (isGuided) scan().catch(() => {});
  }, [isGuided, scan]);

  return (
    <>
      <LoadStatus apiUrl={apiUrl} subject="the AI settings" isLoaded={data !== undefined} error={error} />
      {data && !data.isGuided && (
        <InlineAlert tone="neutral" title="The server chooses the AI">
          Change <code>REVIEW_AI</code> and <code>REVIEW_MODEL</code> in the environment of the worker, and restart it.
        </InlineAlert>
      )}
      {data?.isGuided && (
        <AiForm
          settings={data}
          isLate={isLate}
          onScan={scan}
          onSetUp={(tool) => setUpTool(apiUrl, tool).then(refresh)}
          onTest={(entry) => testAi(apiUrl, entry).then(refresh)}
          onChoose={async (checkId) => {
            await chooseAi(apiUrl, checkId);
            refresh();
            await onChosen?.();
          }}
        />
      )}
    </>
  );
}

interface FormProps {
  settings: AiSettings;
  /** The worker should have answered by now. */
  isLate: boolean;
  onScan: () => Promise<void>;
  onSetUp: (tool: ToolName) => Promise<void>;
  onTest: (entry: AiEntry) => Promise<void>;
  onChoose: (checkId: string) => Promise<void>;
}

export function AiForm({ settings, isLate, onScan, onSetUp, onTest, onChoose }: FormProps) {
  const { tools, isScanning, check, chosen, toolSetup } = settings;
  const { run, isBusy, failure } = useAction();
  const [picked, setPicked] = useState<ReviewAi>();
  const [models, setModels] = useState<Partial<Record<ReviewAi, string>>>({});
  /** The person has agreed to use what passes the test. The older test does not count. */
  const [agreed, setAgreed] = useState<{ olderCheck?: string }>();

  const isReady = (name: ReviewAi) => tools.some((tool) => tool.name === name && tool.version && tool.isSignedIn);
  // Coming back to the page continues with the last choice. A new user starts with what the machine has.
  const reviewAi: ReviewAi =
    picked ?? check?.reviewAi ?? (toolSetup && !toolSetup.isFinished ? toolSetup.tool : undefined) ?? chosen?.reviewAi ?? (isReady('codex') && !isReady('claudeCode') ? 'codex' : 'claudeCode');
  const tool = tools.find(({ name }) => name === reviewAi);
  const saved = [check, chosen].find((one) => one?.reviewAi === reviewAi);
  const listed = tool?.models ?? [];
  const model = models[reviewAi] ?? saved?.reviewModel ?? (reviewAi === 'openrouter' ? undefined : listed[0]?.id);
  // A model that is in use stays a choice, even if the list no longer has it.
  const options = model && !listed.some(({ id }) => id === model) ? [{ id: model, name: model, note: '' }, ...listed] : listed;
  const isTesting = check?.isFinished === false || agreed !== undefined;
  const isNew = check !== null && check.id !== agreed?.olderCheck;

  useEffect(() => {
    if (!agreed || !check?.isFinished || !isNew) return;
    setAgreed(undefined);
    if (!check.failure) run(() => onChoose(check.id));
    // Only a new result matters.
  }, [agreed, check?.id, check?.isFinished]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!model) return;
    const openRouterApiKey = String(new FormData(event.currentTarget).get('openRouterApiKey') ?? '');
    run(async () => {
      await onTest({ reviewAi, reviewModel: model, openRouterApiKey });
      setAgreed({ olderCheck: check?.id });
    });
  }

  return (
    <div className="flex flex-col gap-5">
      {chosen && (
        <Panel className="flex items-center gap-3 p-4">
          <StatusMark tone="pass" />
          <p className="text-sm">
            Reviews use <span className="font-medium">{nameModel(settings, chosen)}</span> through {AI_NAMES[chosen.reviewAi]}.
          </p>
        </Panel>
      )}
      <PlatformPicker
        label="What reviews the code"
        platforms={[describeTool('claudeCode', settings), describeTool('codex', settings), describeRouter()]}
        value={reviewAi}
        onValueChange={setPicked}
        disabled={isTesting || isBusy}
      />
      {isLate && (
        <InlineAlert role="alert" tone="warning" title="The worker does not answer">
          Only the worker can use the AI tools. Make sure that it runs, and has the same <code>INSTALLATION_KEY</code>{' '}
          and database as the API.
        </InlineAlert>
      )}
      {reviewAi !== 'openrouter' && !tool && <Waiting>Looking for {AI_NAMES[reviewAi]} on this machine…</Waiting>}
      {reviewAi !== 'openrouter' && tool && !isReady(reviewAi) && (
        <ToolSetup
          name={reviewAi}
          isInstalled={tool.version !== null}
          progress={toolSetup?.tool === reviewAi ? toolSetup : null}
          isBusy={isBusy}
          isScanning={isScanning}
          onStart={() => run(() => onSetUp(reviewAi))}
          onScan={() => run(onScan)}
        />
      )}
      {(reviewAi === 'openrouter' || isReady(reviewAi)) && (
        // A new form for each AI, so that no value of one is sent to another.
        <form key={reviewAi} onSubmit={handleSubmit} className="flex flex-col gap-5">
          {reviewAi === 'openrouter' && (
            <Field
              label="API key"
              name="openRouterApiKey"
              type="password"
              disabled={isTesting}
              placeholder={saved ? 'Leave empty to keep the saved key' : 'sk-or-…'}
              required={!saved}
              hint={
                <>
                  Create one on{' '}
                  <a href="https://openrouter.ai/keys" target="_blank" rel="noreferrer" className="underline underline-offset-4">
                    openrouter.ai
                  </a>
                  , with a spending limit. Slopslap stores it encrypted.
                </>
              }
            />
          )}
          {options.length > 0 ? (
            <div>
              <Combobox
                label="Model"
                searchLabel="Search models"
                options={options}
                value={model}
                onValueChange={(id) => setModels((current) => ({ ...current, [reviewAi]: id }))}
                disabled={isTesting}
              />
            </div>
          ) : (
            <NoModels reviewAi={reviewAi} isScanning={isScanning} onScan={() => run(onScan)} />
          )}
          {/* The person must be able to read who gets the code before the AI is used (FR-SETUP-003). */}
          <Disclosure reviewAi={reviewAi} />
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Button type="submit" size="lg" disabled={!model || isTesting || isBusy}>
              {isTesting && <LoaderCircle aria-hidden className="animate-spin" />}
              {isTesting ? 'Testing the model…' : `Agree and use ${AI_NAMES[reviewAi]}`}
            </Button>
            <p aria-live="polite" className="text-[13px] text-zinc-600">
              {isTesting ? 'This can take a minute.' : 'You confirm that you may send your code there. A short test question goes first.'}
            </p>
          </div>
        </form>
      )}
      {!isTesting && check?.failure && check.reviewAi === reviewAi && (
        <InlineAlert role="alert" tone="error" title={`${nameModel(settings, check)} cannot be used`}>
          {describeCheckFailure(check.failure, check.reviewAi)}
        </InlineAlert>
      )}
      {failure && <InlineAlert role="alert" tone="error" title={failure} />}
    </div>
  );
}

/** The name of a model, or its ID if the list no longer has it. */
export function nameModel({ tools }: AiSettings, { reviewAi, reviewModel }: { reviewAi: ReviewAi; reviewModel: string }): string {
  return tools.find(({ name }) => name === reviewAi)?.models.find(({ id }) => id === reviewModel)?.name ?? reviewModel;
}

function describeTool(id: ToolName, { tools }: AiSettings): Platform<ReviewAi> {
  const tool = tools.find(({ name }) => name === id);
  const base = { id, name: AI_NAMES[id], icon: <AiIcon name={id} /> };
  if (!tool) return { ...base, status: 'Looking…', tone: 'off' };
  if (!tool.version) return { ...base, status: 'Not installed', tone: 'off' };
  return tool.isSignedIn ? { ...base, status: `Ready · ${tool.version}`, tone: 'ready' } : { ...base, status: 'Not signed in', tone: 'attention' };
}

function describeRouter(): Platform<ReviewAi> {
  return { id: 'openrouter', name: AI_NAMES.openrouter, icon: <AiIcon name="openrouter" />, status: 'With an API key', tone: 'off' };
}

function Waiting({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="flex items-center gap-2 text-sm text-zinc-600">
      <LoaderCircle aria-hidden className="size-4 shrink-0 motion-safe:animate-spin" />
      <span>{children}</span>
    </p>
  );
}

const TOOLS: Record<ToolName, { account: string; command: string; page: string }> = {
  claudeCode: { account: 'Claude', command: 'claude auth login', page: 'https://code.claude.com/docs/en/setup' },
  codex: { account: 'ChatGPT', command: 'codex login', page: 'https://github.com/openai/codex' },
};

interface ToolSetupProps {
  name: ToolName;
  isInstalled: boolean;
  progress: AiSettings['toolSetup'];
  isBusy: boolean;
  isScanning: boolean;
  onStart: () => void;
  onScan: () => void;
}

/** One button installs the tool. Its own sign-in page is the only other step. */
function ToolSetup({ name, isInstalled, progress, isBusy, isScanning, onStart, onScan }: ToolSetupProps) {
  const { account, command, page } = TOOLS[name];
  const isRunning = progress?.isFinished === false;
  return (
    <div className="flex flex-col items-start gap-4">
      {!isRunning && (
        <>
          {progress?.failure && (
            <InlineAlert
              role="alert"
              tone="error"
              title={progress.failure === 'install' ? `${AI_NAMES[name]} could not be installed` : 'The sign-in did not finish'}
              className="w-full"
            >
              {progress.failure === 'install'
                ? 'Check that this machine can reach the internet, and try again.'
                : 'The page is valid for ten minutes. Try again.'}
            </InlineAlert>
          )}
          <p className="text-sm text-zinc-600">
            {isInstalled
              ? `${AI_NAMES[name]} is on this machine. It still needs your ${account} account.`
              : `Slopslap downloads ${AI_NAMES[name]} from its maker to this machine. Then you sign in with your ${account} account.`}
          </p>
          <Button size="lg" disabled={isBusy} onClick={onStart}>
            {isInstalled ? `Sign in to ${AI_NAMES[name]}` : `Install ${AI_NAMES[name]}`}
          </Button>
        </>
      )}
      {isRunning && !progress.signInUrl && (
        <Waiting>
          {isInstalled ? `Starting the sign-in of ${AI_NAMES[name]}…` : `Installing ${AI_NAMES[name]}. This can take a few minutes.`}
        </Waiting>
      )}
      {isRunning && progress.signInUrl && (
        <>
          <Button asChild size="lg">
            <a href={progress.signInUrl} target="_blank" rel="noreferrer">
              Continue with {account} <ArrowUpRight aria-hidden />
            </a>
          </Button>
          <Waiting>Sign in there, and then come back to this page. It continues by itself.</Waiting>
        </>
      )}
      <Fold title="Prefer a terminal, or signing in does not work?">
        <div className="flex flex-col items-start gap-3 text-sm text-zinc-600">
          <p>
            The sign-in page needs a browser on the machine that runs Slopslap. From another computer,{' '}
            {!isInstalled && (
              <>
                <a href={page} target="_blank" rel="noreferrer" className="underline underline-offset-4">
                  install {AI_NAMES[name]}
                </a>{' '}
                and{' '}
              </>
            )}
            run <code className="rounded bg-zinc-100 px-1.5 py-0.5 whitespace-nowrap">{command}</code> on that machine, as the
            Linux user who installed Slopslap.
          </p>
          <Button variant="outline" size="sm" disabled={isScanning || isBusy} onClick={onScan}>
            {isScanning ? 'Looking…' : 'Look again'}
          </Button>
        </div>
      </Fold>
    </div>
  );
}

function NoModels({ reviewAi, isScanning, onScan }: { reviewAi: ReviewAi; isScanning: boolean; onScan: () => void }) {
  if (isScanning) return <Waiting>Loading the models…</Waiting>;
  return (
    <InlineAlert
      tone="warning"
      title="The list of models is not available"
      actions={
        <Button type="button" size="sm" variant="outline" onClick={onScan}>
          Look again
        </Button>
      }
    >
      {reviewAi === 'codex' ? 'Your version of Codex may be too old. Run codex update, and look again.' : `${AI_NAMES[reviewAi]} did not answer.`}
    </InlineAlert>
  );
}
