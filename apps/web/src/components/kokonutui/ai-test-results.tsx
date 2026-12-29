/**
 * @author: @dorianbaffier
 * @description: AI Test Results
 * @license: MIT
 * @website: https://kokonutui.com
 * @github: https://github.com/kokonut-labs/kokonutui
 *
 * Local changes: split into parts that also show reviews and coverage. Added the tones "warn" and "waiting", and left
 * out the sample run, the footer, and the suites that open. The card is flatter and has smaller corners.
 */

import { Check, Clock, Minus, TriangleAlert, X } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

export type Tone = "pass" | "warn" | "fail" | "skip" | "waiting" | "running";

/** A white card inside a soft frame. */
export function Panel({ className, children, ...props }: ComponentProps<"div">) {
  return (
    <div className="h-full rounded-[14px] bg-zinc-950/[0.035] p-[3px] ring-1 ring-black/[0.03]">
      <div
        {...props}
        className={cn(
          "relative isolate overflow-hidden rounded-[11px] bg-white shadow-[0_1px_2px_rgb(0_0_0/0.05)] ring-1 ring-black/[0.06]",
          className
        )}
      >
        {children}
      </div>
    </div>
  );
}

const TICK: Record<Tone, string> = {
  pass: "bg-gradient-to-b from-emerald-300 to-emerald-500",
  warn: "bg-gradient-to-b from-amber-300 to-amber-400",
  fail: "bg-gradient-to-b from-rose-400 to-rose-500",
  skip: "bg-zinc-300",
  waiting: "bg-zinc-200",
  running: "bg-sky-400 motion-safe:animate-pulse",
};

/** One tick per result. It only repeats what the text says, so screen readers skip it. */
export function Ticks({ tones }: { tones: Tone[] }) {
  return (
    <div aria-hidden="true" className="flex h-3.5 gap-[3px]">
      {tones.map((tone, index) => (
        <span
          className={cn(
            "h-full flex-1 rounded-[3px] shadow-[inset_0_1px_0_rgb(255_255_255/0.3)]",
            TICK[tone]
          )}
          key={index}
        />
      ))}
    </div>
  );
}

const STAT = {
  fail: "bg-rose-500/[0.08] text-rose-700 ring-rose-500/15",
  warn: "bg-amber-500/[0.1] text-amber-800 ring-amber-500/20",
  pass: "bg-emerald-500/[0.08] text-emerald-800 ring-emerald-500/15",
  skip: "bg-zinc-500/[0.06] text-zinc-600 ring-zinc-500/10",
};

export function Stat({
  tone,
  children,
}: {
  tone: keyof typeof STAT;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "flex h-5 shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 text-[11.5px] tabular-nums ring-1 ring-inset",
        STAT[tone]
      )}
    >
      {children}
    </span>
  );
}

const MARK = {
  pass: { icon: Check, className: "from-emerald-400 to-emerald-600 text-[#fff]" },
  warn: { icon: TriangleAlert, className: "from-amber-300 to-amber-400 text-[#09090b]" },
  fail: { icon: X, className: "from-rose-400 to-rose-600 text-[#fff]" },
  skip: { icon: Minus, className: "from-zinc-300 to-zinc-400 text-[#fff]" },
  waiting: { icon: Clock, className: "from-zinc-100 to-zinc-200 text-zinc-600" },
};

/** A round status icon. Text next to it must name the status. */
export function StatusMark({ tone, className }: { tone: Tone; className?: string }) {
  if (tone === "running") {
    return (
      <svg
        aria-hidden="true"
        className={cn("size-5 shrink-0 text-sky-600 motion-safe:animate-spin", className)}
        fill="none"
        viewBox="0 0 16 16"
      >
        <circle cx="8" cy="8" opacity="0.2" r="6.25" stroke="currentColor" strokeWidth="1.5" />
        <path
          d="M8 1.75a6.25 6.25 0 0 1 6.25 6.25"
          stroke="currentColor"
          strokeLinecap="round"
          strokeWidth="1.5"
        />
      </svg>
    );
  }
  const { icon: Icon, className: look } = MARK[tone];
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-5 shrink-0 items-center justify-center rounded-full bg-gradient-to-b shadow-[inset_0_1px_0_rgb(255_255_255/0.3)]",
        look,
        className
      )}
    >
      <Icon className="size-3" strokeWidth={2.75} />
    </span>
  );
}
