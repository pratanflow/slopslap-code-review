"use client";

/**
 * @author: @dorianbaffier
 * @description: Uptime Card
 * @version: 1.0.0
 * @date: 2026-10-15
 * @license: MIT
 * @website: https://kokonutui.com
 * @github: https://github.com/kokonut-labs/kokonutui
 *
 * Local changes: one row of days, in which each bar stacks counts and its height is their sum. The bars keep their
 * width. A table with the same numbers replaces the log of incidents.
 */

import { type KeyboardEvent, type PointerEvent, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { Panel } from "./ai-test-results";

export interface UptimeDay {
  /** YYYY-MM-DD */
  date: string;
  /** One count per series. Null if nothing was measured. */
  counts: number[] | null;
}

interface UptimeCardProps {
  title: string;
  /** Names one count, such as "review". */
  unit: string;
  series: { label: string; className: string }[];
  /** Oldest first. The last one is today. */
  days: UptimeDay[];
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

const formatDay = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });

export default function UptimeCard({ title, unit, series, days }: UptimeCardProps) {
  const [active, setActive] = useState<number | null>(null);
  const barsRef = useRef<HTMLDivElement>(null);
  const highest = Math.max(1, ...days.map(({ counts }) => sum(counts ?? [])));

  const describe = ({ counts }: UptimeDay) => {
    if (!counts) return "Not measured";
    const total = sum(counts);
    if (total === 0) return `No ${unit}s`;
    const parts = series.map(({ label }, index) => `${counts[index]} ${label.toLowerCase()}`);
    return parts.filter((_, index) => (counts[index] ?? 0) > 0).join(", ");
  };
  const shown = active === null ? undefined : days[active];
  const summary = shown ? `${formatDay(shown.date)} · ${describe(shown)}` : "Point at a day to see its numbers";

  const handlePointer = (event: PointerEvent<HTMLDivElement>) => {
    const rect = barsRef.current?.getBoundingClientRect();
    if (!rect) return;
    const x = (event.clientX - rect.left) / rect.width;
    setActive(clamp(Math.floor(x * days.length), 0, days.length - 1));
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const move = { ArrowLeft: -1, ArrowRight: 1, Home: -days.length, End: days.length }[event.key];
    if (event.key === "Escape") setActive(null);
    if (move === undefined) return;
    event.preventDefault();
    setActive(clamp((active ?? days.length - 1) + move, 0, days.length - 1));
  };

  return (
    <Panel className="p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
        <h2 className="text-sm text-zinc-600">{title}</h2>
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-zinc-600">
          {series.map(({ label, className }) => (
            <li className="flex items-center gap-1.5" key={label}>
              <span aria-hidden="true" className={cn("size-2 rounded-full", className)} />
              {label}
            </li>
          ))}
        </ul>
      </div>
      <p aria-live="polite" className="mt-1 min-h-6 font-medium text-sm tabular-nums leading-6">
        {summary}
      </p>
      <div
        aria-label={`${title}. Use the arrow keys to move between the days.`}
        aria-valuemax={days.length}
        aria-valuemin={1}
        aria-valuenow={(active ?? days.length - 1) + 1}
        aria-valuetext={summary}
        className="mt-3 touch-pan-y rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:ring-offset-4"
        onBlur={() => setActive(null)}
        onKeyDown={handleKeyDown}
        onPointerDown={handlePointer}
        onPointerLeave={() => setActive(null)}
        onPointerMove={handlePointer}
        role="slider"
        tabIndex={0}
      >
        <div className="flex h-28 border-zinc-200 border-b" ref={barsRef}>
          {days.map(({ date, counts }, index) => (
            <div
              className={cn(
                "flex h-full min-w-0 flex-1 items-end justify-center px-px transition-opacity duration-150",
                active !== null && active !== index && "opacity-50"
              )}
              key={date}
            >
              {counts ? (
                // The first series is at the bottom.
                <div
                  className="flex w-full max-w-6 flex-col-reverse gap-0.5 overflow-hidden rounded-t"
                  style={{ height: `${(sum(counts) / highest) * 100}%` }}
                >
                  {series.map(
                    ({ label, className }, part) =>
                      (counts[part] ?? 0) > 0 && (
                        <span
                          className={cn("min-h-0.5 w-full basis-0", className)}
                          key={label}
                          style={{ flexGrow: counts[part] }}
                        />
                      )
                  )}
                </div>
              ) : (
                <span className="h-1 w-full max-w-6 rounded-t bg-zinc-100" />
              )}
            </div>
          ))}
        </div>
        <div className="mt-2 flex justify-between text-xs text-zinc-600">
          <span>{days[0] && formatDay(days[0].date)}</span>
          <span>Today</span>
        </div>
      </div>
      <details className="mt-3 text-sm">
        <summary className="w-fit cursor-pointer rounded text-zinc-600 outline-none hover:text-zinc-900 focus-visible:ring-2 focus-visible:ring-zinc-400">
          Show as a table
        </summary>
        <div className="mt-2 max-h-72 overflow-auto">
          <table className="w-full text-left tabular-nums [&_td]:py-1.5 [&_td+td]:text-right [&_th]:pb-1 [&_th]:font-normal [&_th+th]:text-right">
            <thead className="text-zinc-600">
              <tr>
                <th>Day</th>
                {series.map(({ label }) => (
                  <th key={label}>{label}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {days.toReversed().map(({ date, counts }) => (
                <tr key={date}>
                  <td>{formatDay(date)}</td>
                  {counts ? (
                    counts.map((value, index) => <td key={series[index]?.label}>{value}</td>)
                  ) : (
                    <td className="text-zinc-600" colSpan={series.length}>
                      Not measured
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </Panel>
  );
}
