"use client";

/**
 * @author: @kokonutui
 * @description: Platform Picker
 * @license: MIT
 * @website: https://kokonutui.com
 * @github: https://github.com/kokonut-labs/kokonutui
 *
 * Local changes: only the grid, as a group of radio buttons that each say what state they are in. The second step,
 * the accounts, and the logos are gone.
 */

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface Platform<Id extends string> {
  id: Id;
  name: string;
  icon: ReactNode;
  /** One line about its state. */
  status: string;
  tone: "ready" | "attention" | "off";
}

const DOTS = {
  ready: "bg-emerald-600",
  attention: "bg-amber-500",
  off: "bg-zinc-300",
};

interface PlatformPickerProps<Id extends string> {
  label: string;
  platforms: Platform<Id>[];
  value?: Id;
  onValueChange: (id: Id) => void;
  disabled?: boolean;
}

export default function PlatformPicker<Id extends string>({
  label,
  platforms,
  value,
  onValueChange,
  disabled,
}: PlatformPickerProps<Id>) {
  return (
    <fieldset className="grid grid-cols-1 gap-2 sm:grid-cols-3" disabled={disabled}>
      <legend className="sr-only">{label}</legend>
      {platforms.map(({ id, name, icon, status, tone }) => (
        <label
          className={cn(
            "relative flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-3 py-3 ring-1 ring-black/[0.1] transition-[background-color,box-shadow,scale] duration-150 ease-out hover:bg-zinc-50 active:scale-[0.98] has-focus-visible:ring-2 has-focus-visible:ring-zinc-400",
            "has-checked:bg-orange-50 has-checked:ring-2 has-checked:ring-orange-500 has-disabled:pointer-events-none has-disabled:opacity-60"
          )}
          key={id}
        >
          <input
            checked={value === id}
            className="sr-only"
            name="platform"
            onChange={() => onValueChange(id)}
            type="radio"
            value={id}
          />
          <span
            aria-hidden="true"
            className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-white text-zinc-900 ring-1 ring-black/[0.08] [&_svg]:size-5"
          >
            {icon}
          </span>
          <span className="min-w-0">
            <span className="block truncate font-medium text-[14px] text-zinc-900">
              {name}
            </span>
            <span className="flex items-center gap-1.5 whitespace-nowrap text-[12.5px] text-zinc-600">
              <span
                aria-hidden="true"
                className={cn("size-1.5 shrink-0 rounded-full", DOTS[tone])}
              />
              {status}
            </span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
