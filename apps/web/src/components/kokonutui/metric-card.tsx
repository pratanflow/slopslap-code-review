/**
 * @author: @dorianbaffier
 * @description: Metric Card
 * @license: MIT
 * @website: https://kokonutui.com
 * @github: https://github.com/kokonut-labs/kokonutui
 *
 * Local changes: only the value and its breakdown, with a color per part, or a note. The chart and its controls are gone.
 */

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Panel } from "./ai-test-results";

interface MetricCardProps {
  label: string;
  /** Null means that there is nothing to measure. */
  value: number | string | null;
  parts?: { label: string; value: number; className: string }[];
  note?: ReactNode;
}

export default function MetricCard({ label, value, parts, note }: MetricCardProps) {
  return (
    <Panel className="h-full p-5">
      <p className="text-sm text-zinc-600">{label}</p>
      {value === null ? (
        <p className="mt-1 font-semibold text-2xl text-zinc-600 leading-10 tracking-tight">
          Not available
        </p>
      ) : (
        <p className="mt-1 font-semibold text-4xl tabular-nums tracking-tight">
          {value}
        </p>
      )}
      {note && <p className="mt-2 text-sm text-zinc-600">{note}</p>}
      {parts && <Breakdown parts={parts} />}
    </Panel>
  );
}

function Breakdown({ parts }: { parts: NonNullable<MetricCardProps["parts"]> }) {
  return (
    <>
      <div aria-hidden="true" className="mt-4 flex h-1.5 gap-0.5 rounded-full bg-zinc-100">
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
      <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1.5 text-sm">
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
