'use client';

import { useRef, useState } from 'react';
import HelpfulRating, { type Answer, type Level, MiniFace } from '@/components/kokonutui/helpful-rating';
import { Button } from '@/components/ui/button';
import { type Feedback, type Flag, MAX_NOTE_LENGTH, type Rating, saveRating, type Verdict } from '@/lib/ratings';
import type { Finding } from '@/lib/reports';
import { describeError } from '@/lib/request';

const VERDICTS: (Level & { id: Verdict })[] = [
  { id: 'correct', label: 'Correct', color: '#047857', mouth: 13 },
  { id: 'incorrect', label: 'Incorrect', color: '#be123c', mouth: -13 },
  { id: 'unsure', label: 'Unsure', color: '#52525b', mouth: 0 },
];
const FLAGS: { id: Flag; label: string }[] = [
  { id: 'duplicate', label: 'Duplicate' },
  { id: 'wrongSeverity', label: 'Wrong severity' },
  { id: 'unnecessary', label: 'Unnecessary' },
];

export interface RatingTarget {
  apiUrl: string;
  repositoryId: string;
  /** Called after the user's rating has changed. */
  onRated: () => void;
}

/** Shows the ratings of a finding, and lets users with write access rate it (FR-FEEDBACK-001). */
export function FindingFeedback({ finding, target }: { finding: Finding; target?: RatingTarget }) {
  // Used until the next refresh of the report brings the same.
  const [saved, setSaved] = useState<{ before: Feedback; feedback: Feedback }>();
  const [isEditing, setIsEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const feedback = saved?.before === finding.feedback ? saved.feedback : finding.feedback;
  const { own } = feedback;
  const container = useRef<HTMLDivElement>(null);

  async function change(rating: Rating | null) {
    if (!target) return;
    setBusy(true);
    setError('');
    try {
      const { apiUrl, repositoryId, onRated } = target;
      setSaved({ before: finding.feedback, feedback: await saveRating(apiUrl, repositoryId, finding.id, rating) });
      setIsEditing(false);
      // The button that had the focus is about to disappear.
      container.current?.focus();
      onRated();
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setBusy(false);
    }
  }

  const total = describeTotal(feedback);
  if (!target && !total) return null;
  const problem = error && (
    <p role="alert" className="mt-2 text-[13px] text-destructive">
      {error}
    </p>
  );
  return (
    <div ref={container} tabIndex={-1} role="group" aria-label="Ratings" className="border-t border-black/[0.06] px-4 py-3 outline-none">
      {target && own && !isEditing && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <OwnRating rating={own} />
          <div className="flex gap-1">
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => setIsEditing(true)}>
              Change
            </Button>
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => void change(null)}>
              Withdraw
            </Button>
          </div>
          {own.note && <p className="w-full text-[13px] break-words whitespace-pre-wrap text-zinc-600">{own.note}</p>}
        </div>
      )}
      {target && (!own || isEditing) && (
        <HelpfulRating
          // Start again with the saved values after a change.
          key={JSON.stringify(own)}
          question="Is this finding correct?"
          levels={VERDICTS}
          reasons={FLAGS.filter(({ id }) => id !== 'wrongSeverity' || finding.severity !== null)}
          initial={{ rating: own?.verdict ?? null, reasons: own?.flags ?? [], note: own?.note ?? '' }}
          maxNoteLength={MAX_NOTE_LENGTH}
          busy={busy}
          startsOpen={isEditing}
          onSubmit={(answer) => void change(readAnswer(answer))}
          onCancel={() => {
            setIsEditing(false);
            setError('');
          }}
        >
          {problem}
        </HelpfulRating>
      )}
      {!isEditing && own && problem}
      {total && <p className="mt-1.5 text-[12.5px] text-zinc-600">{total}</p>}
    </div>
  );
}

function OwnRating({ rating: { verdict, flags } }: { rating: Rating }) {
  const level = VERDICTS.find(({ id }) => id === verdict);
  return (
    <p role="status" className="flex flex-wrap items-center gap-1.5 text-[13px]">
      <span className="font-medium">Your rating:</span>
      {level && (
        <span
          className="flex h-6 items-center gap-0.5 rounded-full pr-2.5 pl-1 text-[12.5px] font-medium text-white"
          style={{ backgroundColor: level.color }}
        >
          <MiniFace bend={level.mouth} />
          {level.label}
        </span>
      )}
      {FLAGS.filter(({ id }) => flags.includes(id)).map(({ id, label }) => (
        <span key={id} className="flex h-6 items-center rounded-full bg-zinc-100 px-2.5 text-[12.5px]">
          {label}
        </span>
      ))}
    </p>
  );
}

function readAnswer({ rating, reasons, note }: Answer): Rating {
  return {
    verdict: VERDICTS.find(({ id }) => id === rating)?.id ?? null,
    flags: FLAGS.map(({ id }) => id).filter((id) => reasons.includes(id)),
    note: note.trim() || null,
  };
}

/** Such as "All ratings: 2 correct, 1 unsure". Return null if nobody has chosen an answer. */
function describeTotal(feedback: Feedback): string | null {
  const parts = VERDICTS.filter(({ id }) => feedback[id] > 0).map(({ id, label }) => `${feedback[id]} ${label.toLowerCase()}`);
  return parts.length > 0 ? `All ratings: ${parts.join(', ')}` : null;
}
