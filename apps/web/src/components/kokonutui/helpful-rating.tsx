"use client";

/**
 * @author: @kokonutui
 * @description: Helpful Rating
 * @version: 1.0.0
 * @date: 2026-11-08
 * @license: MIT
 * @website: https://kokonutui.com
 * @github: https://github.com/kokonut-labs/kokonutui
 *
 * Local changes: a row that fits inside a card, without the large face. The caller sets the answers and reasons, a
 * reason is enough without an answer, and the parent shows the saved rating.
 */

import { Check } from "lucide-react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { type KeyboardEvent, type ReactNode, useId, useRef, useState } from "react";
import { cn } from "@/lib/utils";

export interface Level {
  id: string;
  label: string;
  color: string;
  /** How far the mouth bends: below 0 frowns, above 0 smiles. */
  mouth: number;
}

export interface Answer {
  rating: string | null;
  reasons: string[];
  note: string;
}

interface HelpfulRatingProps {
  question: string;
  levels: Level[];
  reasons: { id: string; label: string }[];
  initial: Answer;
  maxNoteLength: number;
  busy: boolean;
  /** Shows the reasons and the note even before an answer is chosen. */
  startsOpen?: boolean;
  onSubmit: (answer: Answer) => void;
  onCancel: () => void;
  children?: ReactNode;
}

const EASE_OUT = [0.23, 1, 0.32, 1] as const;
const SLIDE = { type: "spring", stiffness: 500, damping: 38 } as const;

export default function HelpfulRating({
  question,
  levels,
  reasons: choices,
  initial,
  maxNoteLength,
  busy,
  startsOpen = false,
  onSubmit,
  onCancel,
  children,
}: HelpfulRatingProps) {
  const uid = useId();
  const [rating, setRating] = useState(initial.rating);
  const [reasons, setReasons] = useState(initial.reasons);
  const [note, setNote] = useState(initial.note);
  const [open, setOpen] = useState(startsOpen);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);

  const pick = (id: string) => {
    setRating(id);
    setOpen(true);
  };

  // Arrow keys move between answers like a radio group.
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[
      event.key
    ];
    if (step) {
      event.preventDefault();
      const next = (i + step + levels.length) % levels.length;
      buttons.current[next]?.focus();
      pick(levels[next]!.id);
    }
  };

  const toggle = (reason: string) =>
    setReasons((all) =>
      all.includes(reason) ? all.filter((r) => r !== reason) : [...all, reason]
    );

  const cancel = () => {
    setRating(initial.rating);
    setReasons(initial.reasons);
    setNote(initial.note);
    setOpen(false);
    onCancel();
  };

  const focusable = Math.max(0, levels.findIndex(({ id }) => id === rating));

  return (
    <MotionConfig reducedMotion="user">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <p className="font-medium text-[13px]" id={`${uid}-question`}>
          {question}
        </p>
        <div
          aria-labelledby={`${uid}-question`}
          className="flex flex-wrap gap-1.5"
          role="radiogroup"
        >
          {levels.map((level, i) => {
            const selected = rating === level.id;
            return (
              <button
                aria-checked={selected}
                className={cn(
                  "relative flex h-8 items-center gap-1 rounded-full bg-zinc-100 pr-3 pl-1.5 font-medium text-[12.5px] outline-hidden transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-zinc-400",
                  selected
                    ? "text-[#fff]"
                    : "text-zinc-600 hover:bg-zinc-200 hover:text-zinc-900 active:bg-zinc-300"
                )}
                disabled={busy}
                key={level.id}
                onClick={() => pick(level.id)}
                onKeyDown={(event) => onKeyDown(event, i)}
                ref={(el) => {
                  buttons.current[i] = el;
                }}
                role="radio"
                tabIndex={i === focusable ? 0 : -1}
                type="button"
              >
                {/* One pill slides to the answer and takes its color. */}
                {selected && (
                  <motion.span
                    aria-hidden="true"
                    className="absolute inset-0 rounded-full"
                    layoutId={`${uid}-picked`}
                    style={{
                      backgroundColor: level.color,
                      transition: "background-color 200ms ease-out",
                    }}
                    transition={SLIDE}
                  />
                )}
                <MiniFace bend={level.mouth} />
                <span className="relative">{level.label}</span>
              </button>
            );
          })}
        </div>
        {!open && (
          <button
            className="text-[12.5px] text-zinc-600 underline decoration-zinc-300 underline-offset-4 outline-hidden hover:text-zinc-900 focus-visible:ring-2 focus-visible:ring-zinc-400"
            onClick={() => setOpen(true)}
            type="button"
          >
            Report something else
          </button>
        )}
      </div>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            animate={{ height: "auto", opacity: 1 }}
            // Leaves room for the focus rings.
            className="-mx-1 overflow-hidden px-1"
            exit={{ height: 0, opacity: 0 }}
            initial={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.25, ease: EASE_OUT }}
          >
            <p className="pt-3 text-[13px] text-zinc-600" id={`${uid}-reasons`}>
              Anything else about it? (optional)
            </p>
            <div
              aria-labelledby={`${uid}-reasons`}
              className="mt-2 flex flex-wrap gap-1.5"
              role="group"
            >
              {choices.map(({ id, label }) => (
                <Chip
                  key={id}
                  on={reasons.includes(id)}
                  onClick={() => toggle(id)}
                  reason={label}
                />
              ))}
            </div>
            <textarea
              aria-label="Reason or explanation"
              className="mt-2 block h-20 w-full resize-y rounded-xl bg-zinc-100 px-3 py-2 text-[14px] outline-hidden placeholder:text-zinc-500 focus-visible:ring-2 focus-visible:ring-zinc-400 [@media(pointer:coarse)]:text-base"
              maxLength={maxNoteLength}
              onChange={(event) => setNote(event.target.value)}
              placeholder="Reason or explanation (optional)"
              value={note}
            />
            {children}
            <div className="mt-3 mb-1 flex flex-wrap gap-2">
              <button
                className="h-9 rounded-full bg-zinc-900 px-4 font-medium text-[13px] text-white outline-hidden transition-colors duration-150 hover:bg-zinc-800 focus-visible:ring-2 focus-visible:ring-zinc-400 disabled:opacity-50"
                disabled={busy || (rating === null && reasons.length === 0)}
                onClick={() => onSubmit({ rating, reasons, note })}
                type="button"
              >
                {busy ? "Saving…" : "Save rating"}
              </button>
              <button
                className="h-9 rounded-full px-4 font-medium text-[13px] text-zinc-600 outline-hidden transition-colors duration-150 hover:bg-zinc-100 focus-visible:ring-2 focus-visible:ring-zinc-400"
                disabled={busy}
                onClick={cancel}
                type="button"
              >
                Cancel
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </MotionConfig>
  );
}

function Chip({
  reason,
  on,
  onClick,
}: {
  reason: string;
  on: boolean;
  onClick: () => void;
}) {
  return (
    <button
      aria-pressed={on}
      className={cn(
        "flex h-8 items-center gap-1 rounded-full border px-3 text-[12.5px] outline-hidden transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-zinc-400",
        on
          ? "border-zinc-900 bg-zinc-900 text-white"
          : "border-zinc-200 hover:border-zinc-400"
      )}
      onClick={onClick}
      type="button"
    >
      {on && <Check aria-hidden="true" className="-ml-0.5 size-3.5" />}
      {reason}
    </button>
  );
}

export function MiniFace({ bend }: { bend: number }) {
  return (
    <svg
      aria-hidden="true"
      className="relative size-5 shrink-0"
      fill="none"
      viewBox="0 0 24 24"
    >
      <circle cx={8.5} cy={9} fill="currentColor" r={1.8} />
      <circle cx={15.5} cy={9} fill="currentColor" r={1.8} />
      <path
        d={`M7 15 Q12 ${15 + bend * 0.35} 17 15`}
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth={2.4}
      />
    </svg>
  );
}
