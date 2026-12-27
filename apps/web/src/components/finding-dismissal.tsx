'use client';

import { useEffect, useRef, useState } from 'react';
import HoldButton from '@/components/kokonutui/hold-button';
import InlineAlert from '@/components/kokonutui/inline-alert';
import { Time } from '@/components/review-status';
import { Button } from '@/components/ui/button';
import { MAX_NOTE_LENGTH, saveDismissal } from '@/lib/ratings';
import type { Finding, FindingTarget } from '@/lib/reports';
import { describeError } from '@/lib/request';

interface Props {
  finding: Finding;
  target?: FindingTarget;
  /** The user has just dismissed or restored this finding, which moved it to another section. */
  hasMoved: boolean;
  onMove: () => void;
}

/** Shows whether a finding was dismissed as intended behavior, and lets users with write access change that. */
export function FindingDismissal({ finding: { id, dismissal }, target, hasMoved, onMove }: Props) {
  const [isOpen, setIsOpen] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const container = useRef<HTMLDivElement>(null);

  // Follow the finding to its new place. Otherwise keyboard users would start again at the top of the page.
  useEffect(() => {
    if (!hasMoved) return;
    container.current?.focus({ preventScroll: true });
    container.current?.scrollIntoView({ block: 'center' });
  }, [hasMoved]);

  async function change(next: { note: string | null } | null) {
    if (!target) return;
    setBusy(true);
    setError('');
    try {
      await saveDismissal(target.apiUrl, target.repositoryId, id, next);
      onMove();
      target.onChanged();
    } catch (cause) {
      setError(describeError(cause));
      setBusy(false);
    }
  }

  if (!target && !dismissal) return null;
  const problem = error && (
    <p role="alert" className="mt-2 text-[13px] text-destructive">
      {error}
    </p>
  );
  return (
    <div
      ref={container}
      tabIndex={-1}
      role="group"
      aria-label="Dismissal"
      className="border-t border-black/[0.06] px-4 py-3 outline-none"
    >
      {dismissal && (
        <InlineAlert
          tone="neutral"
          title="Dismissed as intended behavior"
          actions={
            target && (
              <Button variant="outline" size="sm" disabled={busy} onClick={() => void change(null)}>
                {busy ? 'Restoring…' : 'Restore finding'}
              </Button>
            )
          }
        >
          <p>
            By {dismissal.by ?? 'a deleted account'}, <Time value={dismissal.at} />
          </p>
          {dismissal.note && <p className="mt-1 break-words whitespace-pre-wrap">{dismissal.note}</p>}
          {dismissal.isCarried && (
            <p className="mt-1">
              Kept from an earlier review of this pull request, because the finding and the code around it are the same.
              {target && ' Restoring it also applies there.'}
            </p>
          )}
          {problem}
        </InlineAlert>
      )}
      {target && !dismissal && !isOpen && (
        <button
          type="button"
          aria-expanded={false}
          onClick={() => setIsOpen(true)}
          className="rounded text-[12.5px] text-zinc-600 underline decoration-zinc-300 underline-offset-4 outline-none hover:text-zinc-900 focus-visible:ring-2 focus-visible:ring-zinc-400"
        >
          Is this intended behavior?
        </button>
      )}
      {target && !dismissal && isOpen && (
        <>
          <p className="text-[13px] font-medium">Dismiss as intended behavior</p>
          <p className="mt-0.5 text-[13px] text-zinc-600">
            The finding stays in this report, but no longer counts here or in the summary on GitHub. It stays dismissed
            in later reviews of this pull request until the code around it changes. You can restore it at any time.
          </p>
          <textarea
            autoFocus
            aria-label="Why is it intended?"
            placeholder="Why is it intended? (optional)"
            maxLength={MAX_NOTE_LENGTH}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            className="mt-2 block h-20 w-full resize-y rounded-xl bg-zinc-100 px-3 py-2 text-[14px] outline-hidden placeholder:text-zinc-500 focus-visible:ring-2 focus-visible:ring-zinc-400 [@media(pointer:coarse)]:text-base"
          />
          {problem}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <HoldButton
              variant="grey"
              holdDuration={700}
              disabled={busy}
              completeLabel="Dismissing"
              onHoldComplete={() => void change({ note: note.trim() || null })}
            >
              Hold to dismiss
            </HoldButton>
            <Button variant="ghost" disabled={busy} onClick={() => setIsOpen(false)}>
              Cancel
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
