import { CodeBlock } from '@/components/affectui/code-block';
import VideoPlayer from '@/components/kokonutui/video-player';
import { Fold } from '@/components/ui/fold';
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
      <VideoPlayer src={links.video} poster={links.image} label={`Recording. ${summary}`} />
      <figcaption className="mt-2 text-sm break-words">
        <p>
          <strong className="font-semibold">{isReproduced ? 'Reproduced in a test.' : 'Did not happen in a test.'}</strong> {summary}
        </p>
        <p className="mt-0.5 text-[13px] text-zinc-600">
          The code of this revision ran in a sandbox. The AI wrote the script, which replaces servers and other parts.
        </p>
        <Fold title="Show the script" className="mt-2 text-[13px]">
          {/* The styles of the component win over a margin in its class name. */}
          <div className="mt-1 flex flex-col gap-3">
            <CodeBlock code={script} language="js" maxHeight={320} />
            {stubs.map(({ specifier, code }) => (
              <CodeBlock key={specifier} code={code} filename={`Instead of ${specifier}`} language="js" maxHeight={320} />
            ))}
          </div>
        </Fold>
      </figcaption>
    </figure>
  );
}
