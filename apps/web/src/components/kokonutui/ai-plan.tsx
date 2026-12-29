"use client";

/**
 * @author: @kokonutui
 * @description: AI Plan
 * @license: MIT
 * @website: https://kokonutui.com
 * @github: https://github.com/kokonut-labs/kokonutui
 *
 * Local changes: only the list of steps, for a person who does them. The current step has no spinner, and its
 * content opens below its title. The card is the same as on the other pages. Everything about an agent that writes the
 * plan is gone.
 */

import { motion } from "motion/react";
import type { ReactNode } from "react";
import { Panel } from "@/components/kokonutui/ai-test-results";
import { cn } from "@/lib/utils";

const EASE_OUT = [0.23, 1, 0.32, 1] as const;

export interface PlanStep {
  id: string;
  title: string;
  /** Shown while the step is not the current one: what it will do, and later what came out of it. */
  detail?: string;
}

interface AiPlanProps {
  steps: PlanStep[];
  /** The position of the current step. All before it are done. */
  current: number;
  /** The content of the current step. */
  children: ReactNode;
}

export default function AiPlan({ steps, current, children }: AiPlanProps) {
  return (
    <Panel>
      <ol className="px-4 py-2 sm:px-5 sm:py-3">
        {steps.map((step, index) => {
          const isCurrent = index === current;
          const isDone = index < current;
          return (
            <li
              aria-current={isCurrent ? "step" : undefined}
              className="relative flex list-none items-start gap-4"
              key={step.id}
            >
              {index < steps.length - 1 && (
                <>
                  <span
                    aria-hidden="true"
                    className="absolute top-10 bottom-[-8px] left-[13.5px] w-px bg-[repeating-linear-gradient(to_bottom,var(--color-zinc-300)_0_3px,transparent_3px_6px)]"
                  />
                  <span
                    aria-hidden="true"
                    className={cn(
                      "absolute top-10 bottom-[-8px] left-[13.5px] w-px origin-top bg-orange-500 transition-transform duration-500 motion-reduce:transition-none",
                      isDone ? "scale-y-100" : "scale-y-0"
                    )}
                  />
                </>
              )}
              <span className="relative z-10 mt-2 flex size-7 shrink-0 items-center justify-center">
                <Node index={index} isCurrent={isCurrent} isDone={isDone} />
              </span>
              <div className="min-w-0 flex-1 pt-2.5 pb-3">
                <h2
                  className={cn(
                    "text-sm leading-6",
                    isCurrent && "font-semibold text-zinc-900",
                    isDone && "text-zinc-700",
                    !(isCurrent || isDone) && "text-zinc-500"
                  )}
                >
                  {step.title}
                  {isDone && <span className="sr-only"> (done)</span>}
                </h2>
                {!isCurrent && step.detail && (
                  <p className="text-[13px] text-zinc-500">{step.detail}</p>
                )}
                {isCurrent && (
                  <motion.div
                    animate={{ opacity: 1, y: 0 }}
                    className="pt-2 pb-4"
                    initial={{ opacity: 0, y: 4 }}
                    transition={{ duration: 0.25, ease: EASE_OUT }}
                  >
                    {children}
                  </motion.div>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </Panel>
  );
}

/** The number, then a drawn check. */
function Node({
  index,
  isCurrent,
  isDone,
}: {
  index: number;
  isCurrent: boolean;
  isDone: boolean;
}) {
  if (!isDone) {
    return (
      <span
        className={cn(
          "flex size-7 items-center justify-center rounded-full bg-white font-medium text-xs tabular-nums",
          isCurrent
            ? "text-orange-700 shadow-[0_0_0_4px_rgb(249_115_22/0.12)] ring-1 ring-orange-500/50"
            : "text-zinc-500 outline-dashed outline-1 outline-zinc-300 -outline-offset-1"
        )}
      >
        {index + 1}
      </span>
    );
  }
  return (
    <span className="flex size-7 items-center justify-center rounded-full bg-orange-500 text-[#09090b]">
      <svg
        aria-hidden="true"
        className="size-3.5"
        fill="none"
        viewBox="0 0 12 12"
      >
        <motion.path
          animate={{ pathLength: 1 }}
          d="M2.5 6.2 5 8.6l4.5-5"
          initial={{ pathLength: 0 }}
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="2"
          transition={{ duration: 0.3, ease: EASE_OUT, delay: 0.1 }}
        />
      </svg>
    </span>
  );
}
