import type { Recording } from '@/lib/reports';

interface Props {
  recording: Recording;
  /** Where the picture and the video are. */
  links: { image: string; video: string };
}

/** Shows what happened when the code of a finding ran. */
export function FindingRecording({ recording, links }: Props) {
  const { isReproduced, checks, script, stubs } = recording;
  const [shown] = isReproduced ? checks.filter(({ isMet }) => !isMet) : checks;
  const summary = shown && `${shown.label}: expected ${shown.expected}, observed ${shown.actual}`;
  return (
    <figure className="mt-4">
      {/* It has no sound, and the text below says what it shows. */}
      <video
        className="aspect-video w-full rounded-lg border bg-zinc-100"
        src={links.video}
        poster={links.image}
        aria-label={`Recording. ${summary}`}
        controls
        muted
        playsInline
        preload="none"
      />
      <figcaption className="mt-2 text-sm break-words">
        <p>
          <strong className="font-semibold">{isReproduced ? 'Reproduced in a test.' : 'Did not happen in a test.'}</strong> {summary}
        </p>
        <p className="mt-0.5 text-[13px] text-zinc-600">
          The code of this revision ran in a sandbox. The AI wrote the script, which replaces servers and other parts.
        </p>
        <details className="mt-1 text-[13px]">
          <summary className="cursor-pointer text-zinc-600 hover:text-zinc-900">Show the script</summary>
          <Code>{script}</Code>
          {stubs.map(({ specifier, code }) => (
            <div key={specifier}>
              <p className="mt-2 text-zinc-600">
                Instead of <code className="font-mono">{specifier}</code>
              </p>
              <Code>{code}</Code>
            </div>
          ))}
        </details>
      </figcaption>
    </figure>
  );
}

function Code({ children }: { children: string }) {
  return (
    <pre className="mt-1 max-h-80 overflow-auto rounded-lg bg-zinc-50 p-3 font-mono text-[12px] text-zinc-700">{children}</pre>
  );
}
