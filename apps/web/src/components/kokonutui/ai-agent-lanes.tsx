/**
 * @author: @kokonutui
 * @description: AI Agent Lanes
 * @version: 1.1.0
 * @date: 2026-10-21
 * @license: MIT
 * @website: https://kokonutui.com
 * @github: https://github.com/kokonut-labs/kokonutui
 *
 * Local changes: shows steps that have ended, one per row, in a color per result. The playback, the sub-agents, and
 * the answer are gone.
 */

import { cn } from "@/lib/utils";
import { Panel, StatusMark } from "./ai-test-results";

export interface LaneStep {
  label: string;
  tone: "pass" | "fail" | "skip";
  /** Milliseconds, on any common clock. */
  start: number;
  end: number;
  /** Such as "4.2 s". */
  duration: string;
  /** Why it failed. */
  note?: string;
}

const BAR = {
  pass: "bg-emerald-500",
  fail: "bg-rose-500",
  skip: "bg-zinc-300",
};
const RESULT = { pass: "Succeeded", fail: "Failed", skip: "Cancelled" };

/** Steps on a common time line, so that waiting and parallel work are visible. */
export default function AIAgentLanes({ title, steps }: { title: string; steps: LaneStep[] }) {
  const start = Math.min(...steps.map((step) => step.start));
  const length = Math.max(1, Math.max(...steps.map((step) => step.end)) - start);
  const percent = (ms: number) => `${(ms / length) * 100}%`;
  return (
    <Panel>
      <h3 className="border-black/[0.06] border-b px-4 py-3 font-medium text-sm">{title}</h3>
      <ol className="flex flex-col p-1.5">
        {steps.map((step, index) => (
          <li
            className="grid grid-cols-[1.25rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 rounded-xl px-2.5 py-2 text-sm transition-colors duration-150 hover:bg-zinc-50 sm:grid-cols-[1.25rem_minmax(0,15rem)_minmax(0,1fr)_5rem]"
            key={index}
          >
            <StatusMark tone={step.tone} />
            <span className="min-w-0">
              {step.label}
              <span className="sr-only">: {RESULT[step.tone]}</span>
              {step.note && <span className="block text-[13px] text-rose-700">{step.note}</span>}
            </span>
            <span className="text-right text-zinc-600 tabular-nums sm:order-last">{step.duration}</span>
            {/* The numbers beside it say the same. */}
            <span
              aria-hidden="true"
              className="relative col-span-2 col-start-2 h-2 rounded-full bg-zinc-100 sm:col-span-1 sm:col-start-auto"
            >
              <span
                className={cn("absolute inset-y-0 min-w-1 rounded-full", BAR[step.tone])}
                // A short step at the end stays inside the track.
                style={{ left: `min(${percent(step.start - start)}, 100% - 4px)`, width: percent(step.end - step.start) }}
              />
            </span>
          </li>
        ))}
      </ol>
    </Panel>
  );
}
