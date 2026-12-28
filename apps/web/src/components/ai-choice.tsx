'use client';

import { Bot, Cloud, RefreshCw, SquareTerminal } from 'lucide-react';
import { type FormEvent, type ReactNode, useCallback, useEffect, useState } from 'react';
import { DisclosureText } from '@/components/data-disclosure';
import { Panel, StatusMark } from '@/components/kokonutui/ai-test-results';
import InlineAlert from '@/components/kokonutui/inline-alert';
import PlatformPicker, { type Platform } from '@/components/kokonutui/platform-picker';
import { LoadStatus } from '@/components/load-status';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { useAction } from '@/hooks/use-action';
import { usePolled } from '@/hooks/use-polled';
import {
  AI_NAMES,
  type AiSettings,
  chooseAi,
  describeCheckFailure,
  fetchAiSettings,
  findAiTools,
  type ReviewAi,
  testAi,
} from '@/lib/setup';

/** The worker looks every few seconds. After this time it probably does not run. */
const WORKER_ANSWERS_MS = 30_000;

const ICONS: Record<ReviewAi, ReactNode> = {
  claudeCode: <SquareTerminal aria-hidden />,
  codex: <Bot aria-hidden />,
  openrouter: <Cloud aria-hidden />,
};

const isActive = ({ isScanning, check }: AiSettings) => isScanning || check?.isFinished === false;

/** Finds the AI tools of the machine, tests a model, and uses it for the reviews (FR-SETUP-003). */
export function AiChoice({ apiUrl, onChosen }: { apiUrl: string; onChosen?: () => Promise<void> }) {
  const load = useCallback(() => fetchAiSettings(apiUrl), [apiUrl]);
  const { data, error, refresh } = usePolled(load, isActive);
  const isWaiting = data !== undefined && isActive(data);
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
          onTest={async (entry) => {
            await testAi(apiUrl, entry);
            refresh();
          }}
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
  onTest: (entry: { reviewAi: ReviewAi; reviewModel: string; openRouterApiKey: string }) => Promise<void>;
  onChoose: (checkId: string) => Promise<void>;
}

export function AiForm({ settings, isLate, onScan, onTest, onChoose }: FormProps) {
  const { tools, isScanning, check, chosen } = settings;
  const { run, isBusy, failure } = useAction();
  const [picked, setPicked] = useState<ReviewAi>();
  // Coming back to the page continues with the last test.
  const reviewAi = picked ?? check?.reviewAi ?? chosen?.reviewAi;
  const tool = tools.find(({ name }) => name === reviewAi);
  const isTesting = check?.isFinished === false;
  const platforms: Platform<ReviewAi>[] = [
    describeTool('claudeCode', settings),
    describeTool('codex', settings),
    { id: 'openrouter', name: AI_NAMES.openrouter, icon: ICONS.openrouter, status: 'With an API key', tone: 'off' },
  ];
  const isUsable = reviewAi === 'openrouter' || (tool?.version && tool.isSignedIn);
  const saved = check?.reviewAi === reviewAi ? check : chosen?.reviewAi === reviewAi ? chosen : undefined;

  function handleTest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!reviewAi) return;
    const values = new FormData(event.currentTarget);
    const read = (name: string) => String(values.get(name) ?? '');
    run(() => onTest({ reviewAi, reviewModel: read('reviewModel'), openRouterApiKey: read('openRouterApiKey') }));
  }

  return (
    <div className="flex flex-col gap-5">
      {chosen && (
        <Panel className="flex items-center gap-3 p-4">
          <StatusMark tone="pass" />
          <p className="text-sm">
            Reviews use <span className="font-medium">{chosen.reviewModel}</span> through {AI_NAMES[chosen.reviewAi]}.
          </p>
        </Panel>
      )}
      <PlatformPicker label="What reviews the code" platforms={platforms} value={reviewAi} onValueChange={setPicked} disabled={isTesting} />
      <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-zinc-600" aria-live="polite">
        <span>{isScanning ? 'Looking for AI tools on the machine…' : 'Tools on the machine that runs the worker.'}</span>
        <Button variant="outline" size="sm" disabled={isScanning || isBusy} onClick={() => run(onScan)}>
          <RefreshCw aria-hidden /> Look again
        </Button>
      </div>
      {isLate && (
        <InlineAlert role="alert" tone="warning" title="The worker does not answer">
          Only the worker can use the AI tools. Make sure that it runs, and has the same <code>INSTALLATION_KEY</code>{' '}
          and database as the API.
        </InlineAlert>
      )}
      {tool && !isUsable && <ToolHelp name={tool.name} isInstalled={tool.version !== null} />}
      {reviewAi && isUsable && (
        // A new form for each AI, so that no value of one is sent to another.
        <form key={reviewAi} onSubmit={handleTest} className="space-y-4">
          {reviewAi === 'openrouter' && (
            <Field
              label="OpenRouter API key"
              name="openRouterApiKey"
              type="password"
              disabled={isTesting}
              placeholder={saved ? 'Leave empty to keep the saved key' : 'sk-or-…'}
              required={!saved}
              hint="Set a spending limit for the key. Slopslap stores it encrypted."
            />
          )}
          <Field
            label="Model"
            name="reviewModel"
            required
            disabled={isTesting}
            defaultValue={saved?.reviewModel}
            placeholder={MODEL_EXAMPLES[reviewAi]}
            hint={MODEL_HINTS[reviewAi]}
          />
          <Button type="submit" variant={check?.isFinished && !check.failure ? 'outline' : 'default'} disabled={isTesting || isBusy}>
            {isTesting ? 'Testing…' : 'Test the model'}
          </Button>
          <p className="text-[13px] text-zinc-600">
            {isTesting
              ? 'Waiting for the answer. This can take a minute.'
              : 'Sends one short question, without any code. It counts towards your plan or credit.'}
          </p>
        </form>
      )}
      {check?.failure && check.reviewAi === reviewAi && (
        <InlineAlert role="alert" tone="error" title={`${check.reviewModel} cannot be used`}>
          {describeCheckFailure(check.failure, check.reviewAi)}
        </InlineAlert>
      )}
      {check?.isFinished && !check.failure && check.reviewAi === reviewAi && (
        <Confirmation key={check.id} check={check} isBusy={isBusy} onConfirm={() => run(() => onChoose(check.id))} />
      )}
      {failure && <InlineAlert role="alert" tone="error" title={failure} />}
    </div>
  );
}

const MODEL_EXAMPLES: Record<ReviewAi, string> = {
  claudeCode: 'sonnet',
  codex: 'The name of a model',
  openrouter: 'provider/model',
};
const MODEL_HINTS: Record<ReviewAi, string> = {
  claudeCode: 'A short name such as haiku, sonnet, or opus, or the full name of a model.',
  codex: 'The command /model in Codex lists the names that your account can use.',
  openrouter: 'As in the address of the model on openrouter.ai.',
};

function describeTool(id: 'claudeCode' | 'codex', { tools, isScanning }: AiSettings): Platform<ReviewAi> {
  const tool = tools.find(({ name }) => name === id);
  const base = { id, name: AI_NAMES[id], icon: ICONS[id] };
  if (!tool) return { ...base, status: isScanning ? 'Looking…' : 'Unknown', tone: 'off' };
  if (!tool.version) return { ...base, status: 'Not installed', tone: 'off' };
  return tool.isSignedIn
    ? { ...base, status: `Ready · ${tool.version}`, tone: 'ready' }
    : { ...base, status: 'Not signed in', tone: 'attention' };
}

const TOOL_HELP = {
  claudeCode: { command: 'claude auth login', page: 'https://code.claude.com/docs/en/setup' },
  codex: { command: 'codex login', page: 'https://github.com/openai/codex' },
};

function ToolHelp({ name, isInstalled }: { name: ReviewAi; isInstalled: boolean }) {
  if (name === 'openrouter') return null;
  const { command, page } = TOOL_HELP[name];
  return (
    <InlineAlert tone="neutral" title={isInstalled ? `Sign in to ${AI_NAMES[name]}` : `${AI_NAMES[name]} is not installed`}>
      {!isInstalled && (
        <>
          <a href={page} target="_blank" rel="noreferrer" className="underline underline-offset-4">
            Install it
          </a>{' '}
          first.{' '}
        </>
      )}
      Run <code className="rounded bg-zinc-100 px-1.5 py-0.5">{command}</code> on the machine of the worker, as the same
      Linux user, and then look again.
    </InlineAlert>
  );
}

interface ConfirmationProps {
  check: NonNullable<AiSettings['check']>;
  isBusy: boolean;
  onConfirm: () => void;
}

/** The person must read who gets the code before the AI is used (FR-SETUP-003). */
function Confirmation({ check, isBusy, onConfirm }: ConfirmationProps) {
  const [hasRead, setHasRead] = useState(false);
  return (
    <div className="space-y-4">
      <p role="status" className="flex items-center gap-2 text-sm font-medium">
        <StatusMark tone="pass" /> {check.reviewModel} answered.
      </p>
      <DisclosureText reviewAi={check.reviewAi} />
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          checked={hasRead}
          onChange={(event) => setHasRead(event.target.checked)}
          className="mt-0.5 size-4 accent-orange-600"
        />
        I may send the code of the connected repositories to this provider, and its terms allow this use.
      </label>
      <Button disabled={!hasRead || isBusy} onClick={onConfirm}>
        Use {check.reviewModel}
      </Button>
    </div>
  );
}
