/**
 * @author: @dorianbaffier
 * @description: Inline Alert
 * @license: MIT
 * @website: https://kokonutui.com
 * @github: https://github.com/kokonut-labs/kokonutui
 *
 * Local changes: shows any message in one of three tones, with an icon of its own if needed. The deployment checks and their animation are gone.
 */

import { Ban, CircleAlert, type LucideIcon, TriangleAlert } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

const TONES = {
  error: {
    icon: CircleAlert,
    box: "border-rose-200 bg-rose-50",
    tile: "bg-rose-600 text-[#fff]",
  },
  warning: {
    icon: TriangleAlert,
    box: "border-amber-200 bg-amber-50",
    tile: "bg-amber-400 text-[#09090b]",
  },
  neutral: {
    icon: Ban,
    box: "border-zinc-200 bg-white",
    tile: "bg-zinc-200 text-zinc-700",
  },
};

interface InlineAlertProps extends Omit<ComponentProps<"div">, "title"> {
  tone: keyof typeof TONES;
  title: ReactNode;
  /** Instead of the icon of the tone. */
  icon?: LucideIcon;
  actions?: ReactNode;
}

export default function InlineAlert({
  tone,
  title,
  icon,
  actions,
  children,
  className,
  ...props
}: InlineAlertProps) {
  const { icon: toneIcon, box, tile } = TONES[tone];
  const Icon = icon ?? toneIcon;
  return (
    <div
      {...props}
      className={cn(
        "flex gap-3 rounded-2xl border p-4 text-zinc-900",
        box,
        className
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "flex size-7 shrink-0 items-center justify-center rounded-full",
          tile
        )}
      >
        <Icon className="size-4" />
      </span>
      <div className="min-w-0 flex-1 pt-0.5">
        <p className="font-semibold text-[14.5px] leading-6">{title}</p>
        {children && (
          <div className="mt-0.5 text-[13.5px] text-zinc-700">{children}</div>
        )}
        {actions && (
          <div className="flex flex-wrap items-center gap-2 pt-3">{actions}</div>
        )}
      </div>
    </div>
  );
}
