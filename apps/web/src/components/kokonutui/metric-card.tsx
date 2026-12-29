/**
 * @author: @dorianbaffier
 * @description: Metric Card
 * @license: MIT
 * @website: https://kokonutui.com
 * @github: https://github.com/kokonut-labs/kokonutui
 *
 * Local changes: only the value and its breakdown, with a color per part, or a note. The chart and its controls are gone.
 * Several of them share one card, because their numbers explain each other.
 */

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Panel } from "./ai-test-results";

interface MetricProps {
  label: string;
  /** Null means that there is nothing to measure. */
  value: ReactNode | null;
  parts?: { label: string; value: number; className: string }[];
  note?: ReactNode;
  className?: string;
}

export default function MetricCard(props: MetricProps) {
  return (
    <Panel>
      <Metric {...props} />
    </Panel>
  );
}

/** One card with a line between its metrics. The columns come from the class name. */
export function MetricGroup({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <Panel>
      {/* The gaps show the color behind them as lines, wherever the grid breaks. */}
      <div className={cn("grid gap-px bg-zinc-100 *:bg-white", className)}>{children}</div>
    </Panel>
  );
}

export function Metric({ label, value, parts, note, className }: MetricProps) {
  return (
    <div className={cn("p-4", className)}>
      <p className="text-[13px] text-zinc-600">{label}</p>
      <p className={cn("mt-1 font-semibold text-2xl tabular-nums tracking-tight", value === null && "text-lg text-zinc-600 leading-8")}>
        {value === null ? "Not available" : value}
      </p>
      {note && <p className="mt-1.5 text-[13px] text-zinc-600">{note}</p>}
      {parts && <Breakdown parts={parts} />}
    </div>
  );
}

function Breakdown({ parts }: { parts: NonNullable<MetricProps["parts"]> }) {
  return (
    <>
      <div aria-hidden="true" className="mt-3 flex h-1.5 gap-0.5 rounded-full bg-zinc-100">
        {parts
          .filter((part) => part.value > 0)
          .map((part) => (
            <span
              className={cn("min-w-0 rounded-full", part.className)}
              key={part.label}
              style={{ flexGrow: part.value }}
            />
          ))}
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-x-5 gap-y-1 text-[13px]">
        {parts.map((part) => (
          <div className="flex items-center gap-2" key={part.label}>
            <span
              aria-hidden="true"
              className={cn("size-2 shrink-0 rounded-full", part.className)}
            />
            <dt className="flex-1 text-zinc-600">{part.label}</dt>
            <dd className="font-medium tabular-nums">{part.value}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}
