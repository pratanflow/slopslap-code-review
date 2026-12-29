"use client";

/**
 * @author: @dorianbaffier
 * @description: AI Stack Trace
 * @license: MIT
 * @website: https://kokonutui.com
 * @github: https://github.com/kokonut-labs/kokonutui
 *
 * Local changes: shows a claim about code in place of an error, in a color per tone. A frame is a piece of evidence
 * with a link and an observation, and starts open.
 */

import { ArrowUpRight, ChevronRight, type LucideIcon } from "lucide-react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { type ReactNode, useState } from "react";
import { cn } from "@/lib/utils";
import { Panel } from "./ai-test-results";

const EASE_OUT = [0.23, 1, 0.32, 1] as const;

const TONES = {
  rose: {
    wash: "rgb(244 63 94 / 0.12)",
    mark: "from-rose-400 to-rose-600 text-[#fff]",
    label: "text-rose-700",
    line: "border-rose-400",
  },
  amber: {
    wash: "rgb(245 158 11 / 0.14)",
    mark: "from-amber-300 to-amber-400 text-[#09090b]",
    label: "text-amber-800",
    line: "border-amber-400",
  },
  sky: {
    wash: "rgb(14 165 233 / 0.1)",
    mark: "from-sky-400 to-sky-600 text-[#fff]",
    label: "text-sky-800",
    line: "border-sky-400",
  },
  zinc: {
    wash: "rgb(113 113 122 / 0.08)",
    mark: "from-zinc-400 to-zinc-500 text-white",
    label: "text-zinc-700",
    line: "border-zinc-300",
  },
};

export interface Frame {
  /** Where the code is, such as "src/pay.ts:5". */
  place: string;
  href: string;
  observation: string;
}

interface StackTraceProps {
  tone: keyof typeof TONES;
  icon: LucideIcon;
  /** Names the kind of claim, such as "High". */
  label: string;
  category: string;
  title: string;
  /** Details between the title and the frames. */
  children: ReactNode;
  framesTitle: string;
  frames: Frame[];
  /** Below the frames. */
  footer?: ReactNode;
}

export default function AIStackTrace({
  tone,
  icon: Icon,
  label,
  category,
  title,
  children,
  framesTitle,
  frames,
  footer,
}: StackTraceProps) {
  const look = TONES[tone];
  return (
    <MotionConfig reducedMotion="user">
      <Panel>
        {/* A wash behind the claim, fading down into the frames. */}
        <span
          aria-hidden="true"
          className="absolute inset-x-0 top-0 -z-10 h-28"
          style={{
            background: `radial-gradient(90% 100% at 0% 0%, ${look.wash}, transparent 70%)`,
          }}
        />
        <div className="flex items-center gap-2 px-4 pt-3.5 text-[13px]">
          <span
            aria-hidden="true"
            className={cn(
              "flex size-5 shrink-0 items-center justify-center rounded-full bg-gradient-to-b shadow-[inset_0_1px_0_rgb(255_255_255/0.3)]",
              look.mark
            )}
          >
            <Icon className="size-3" strokeWidth={2.75} />
          </span>
          <span className={cn("font-semibold", look.label)}>{label}</span>
          <span className="truncate text-zinc-500">{category}</span>
        </div>
        <h3 className="break-words px-4 pt-2 font-semibold text-[15.5px] text-zinc-900 leading-6">
          {title}
        </h3>
        <div className="px-4 pt-2 pb-4">{children}</div>
        {frames.length > 0 && (
          <div className="border-black/[0.06] border-t px-2 py-2">
            <p className="px-2 pt-1 pb-0.5 text-[12px] text-zinc-500">
              {framesTitle}
            </p>
            <ol>
              {frames.map((frame, index) => (
                <FrameRow frame={frame} key={index} line={look.line} />
              ))}
            </ol>
          </div>
        )}
        {footer}
      </Panel>
    </MotionConfig>
  );
}

function FrameRow({ frame, line }: { frame: Frame; line: string }) {
  const [open, setOpen] = useState(true);
  return (
    <li>
      <div className="flex items-center gap-1">
        <button
          aria-expanded={open}
          className="flex min-h-8 min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1 text-left outline-none transition-colors duration-150 hover:bg-zinc-50 focus-visible:ring-2 focus-visible:ring-zinc-400"
          onClick={() => setOpen((current) => !current)}
          type="button"
        >
          <ChevronRight
            aria-hidden="true"
            className={cn(
              "size-3 shrink-0 text-zinc-400 transition-transform duration-200",
              open && "rotate-90"
            )}
          />
          <code className="min-w-0 break-all font-mono text-[12px] text-zinc-700">
            {frame.place}
          </code>
        </button>
        <a
          aria-label={`Open ${frame.place} on GitHub`}
          className="flex size-8 shrink-0 items-center justify-center rounded-lg text-zinc-500 outline-none transition-colors duration-150 hover:bg-zinc-100 hover:text-zinc-900 focus-visible:ring-2 focus-visible:ring-zinc-400"
          href={frame.href}
          rel="noreferrer"
          target="_blank"
        >
          <ArrowUpRight aria-hidden="true" className="size-4" />
        </a>
      </div>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            animate={{ height: "auto", opacity: 1 }}
            className="overflow-hidden"
            exit={{ height: 0, opacity: 0 }}
            initial={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.25, ease: EASE_OUT }}
          >
            <p
              className={cn(
                "mr-2 mb-2 ml-7 break-words border-l-2 bg-zinc-50 px-3 py-2 text-[13px] text-zinc-700",
                line
              )}
            >
              {frame.observation}
            </p>
          </motion.div>
        )}
      </AnimatePresence>
    </li>
  );
}
