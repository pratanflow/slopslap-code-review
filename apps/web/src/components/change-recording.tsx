import { Play, Video } from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';
import { CodeBlock } from '@/components/affectui/code-block';
import { Panel, StatusMark } from '@/components/kokonutui/ai-test-results';
import InlineAlert from '@/components/kokonutui/inline-alert';
import VideoPlayer, { type VideoPlayerHandle } from '@/components/kokonutui/video-player';
import { Button } from '@/components/ui/button';
import { Fold } from '@/components/ui/fold';
import {
  type ChangeRecording as Recording,
  type ChangeRecordingFailure,
  type FindingTarget,
  linkToChangeRecording,
  requestChangeRecording,
  type ReviewDetails,
} from '@/lib/reports';
import { describeError } from '@/lib/request';

interface Props {
  apiUrl: string;
  repositoryId: string;
  review: ReviewDetails;
  recording: Recording | null;
  /** Set if the user may ask for a video. */
  target?: FindingTarget;
}

const FAILURES: Record<ChangeRecordingFailure, string> = {
  off: 'Recordings are switched off. The operator can run "slopslap recordings on" on the machine, and then you can try again.',
  nothing: 'The change has no JavaScript or TypeScript code that can run by itself.',
  impossible: 'The AI found nothing in this change that can be shown this way.',
  script: 'The script of the AI did not work, not even after a correction. Another try can help.',
  ai: 'The AI gave no usable answer. Try again later.',
  unavailable: 'GitHub or the recorder did not work, or Slopslap was restarted. Try again.',
};

/** Shows what the pull request does in a video, or lets people ask for one (FR-VERIFY-004). */
export function ChangeRecording({ apiUrl, repositoryId, review, recording, target }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!recording && !target) return null;

  async function request() {
    if (!target) return;
    setBusy(true);
    setError('');
    try {
      await requestChangeRecording(apiUrl, repositoryId, review.id);
      target.onChanged();
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setBusy(false);
    }
  }
  const button = (label: string) =>
    target && (
      <Button variant="outline" disabled={busy} onClick={() => void request()}>
        <Video aria-hidden />
        {busy ? 'Requesting…' : label}
      </Button>
    );

  return (
    <section id="recording" className="scroll-mt-20">
      <h2 className="text-[15px] font-semibold tracking-tight">See the change work</h2>
      {/* The live region stays on the page, because screen readers announce only changes to it. */}
      <div aria-live="polite" className="mt-3">
        {!recording && (
          <Panel className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
            <p className="max-w-prose text-zinc-600">
              Record a short video of what this pull request does. It runs the changed code in a sandbox and asks the AI one or two questions.
            </p>
            {button('Record this change')}
          </Panel>
        )}
        {(recording?.status === 'waiting' || recording?.status === 'running') && (
          <Panel className="flex items-center gap-3 p-4 text-sm">
            <StatusMark tone="running" />
            <p>
              {recording.status === 'waiting' ? 'Waiting for the recorder.' : 'Recording. This usually takes about a minute.'}{' '}
              <span className="text-zinc-600">You can leave this page.</span>
            </p>
          </Panel>
        )}
        {recording?.status === 'failed' && (
          <InlineAlert tone="neutral" title="There is no video" actions={button('Try again')}>
            <p>{FAILURES[recording.failure]}</p>
            {recording.reason && <p className="mt-1 break-words">Its reason: {recording.reason}</p>}
          </InlineAlert>
        )}
      </div>
      {recording?.status === 'finished' && (
        <Finished
          // A new video starts at its beginning.
          key={recording.finishedAt}
          recording={recording}
          links={linkToChangeRecording(apiUrl, repositoryId, review.id, recording.finishedAt)}
          headSha={review.headSha}
          again={button('Record again')}
        />
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      )}
    </section>
  );
}

interface FinishedProps {
  recording: Extract<Recording, { status: 'finished' }>;
  links: { image: string; video: string };
  headSha: string;
  again: ReactNode;
}

function Finished({ recording, links, headSha, again }: FinishedProps) {
  const { title, checks, notShown, script, stubs, isReused } = recording;
  const player = useRef<VideoPlayerHandle>(null);
  const met = checks.filter(({ isMet }) => isMet).length;
  return (
    <>
      <VideoPlayer ref={player} src={links.video} poster={links.image} label={`Recording. ${title}`} />
      <p className="mt-3 text-sm font-medium break-words">{title}</p>
      <p className="mt-0.5 text-[13px] text-zinc-600">
        {met} of {checks.length} as expected, at commit <code className="font-mono">{headSha.slice(0, 7)}</code>.
        {isReused && ' With the script of an earlier commit, so no AI was asked.'}
      </p>
      {/* The panel fills its parent, so it needs one of its own. */}
      <div className="mt-3">
        <Panel>
          <ul className="divide-y divide-zinc-100 text-sm">
            {checks.map(({ label, expected, actual, isMet, startMs }, index) => (
              <li key={index}>
                <button
                  type="button"
                  onClick={() => player.current?.playFrom(startMs / 1000)}
                  className="flex w-full items-start gap-3 px-4 py-3 text-left outline-none hover:bg-zinc-50 focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:ring-inset"
                >
                  <StatusMark tone={isMet ? 'pass' : 'fail'} />
                  <span className="min-w-0 flex-1 break-words">
                    <span className="sr-only">{isMet ? 'As expected: ' : 'Not as expected: '}</span>
                    {label}
                    <span className="block text-[13px] text-zinc-600">
                      {isMet ? `Observed ${actual}` : `Expected ${expected}, observed ${actual}`}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1 text-[13px] text-zinc-600 tabular-nums">
                    <Play aria-hidden className="size-3" />
                    <span className="sr-only">Play from </span>
                    {formatMoment(startMs)}
                  </span>
                </button>
              </li>
            ))}
            {notShown.map((text, index) => (
              <li key={`not-shown-${index}`} className="flex items-start gap-3 px-4 py-3">
                <StatusMark tone="skip" />
                <span className="min-w-0 break-words">
                  {text}
                  <span className="block text-[13px] text-zinc-600">Not shown in the video</span>
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      </div>
      {met < checks.length && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm">
          <p className="text-zinc-600">Either the change does not work as promised, or the script of the AI is wrong.</p>
          {again}
        </div>
      )}
      <p className="mt-3 text-[13px] text-zinc-600">
        The changed code ran in a sandbox, not the whole application. The AI wrote the script, which replaces servers and other parts. The
        video does not replace the review.
      </p>
      <Fold title="Show the script" className="mt-2 text-[13px]">
        <div className="flex flex-col gap-3">
          <CodeBlock code={script} language="js" maxHeight={320} />
          {stubs.map(({ specifier, code }) => (
            <CodeBlock key={specifier} code={code} filename={`Instead of ${specifier}`} language="js" maxHeight={320} />
          ))}
        </div>
      </Fold>
    </>
  );
}

/** Most videos take a few seconds, so whole seconds would look the same. */
function formatMoment(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`;
}
