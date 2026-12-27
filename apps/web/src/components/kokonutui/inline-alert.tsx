/**
 * @author: @dorianbaffier
 * @description: Inline Alert
 * @license: MIT
 * @website: https://kokonutui.com
 * @github: https://github.com/kokonut-labs/kokonutui
 *
 * Local changes: shows any message in one of three tones. The deployment checks and their animation are gone.
 */

import { Ban, CircleAlert, TriangleAlert } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

const TONES = {
  error: {
    icon: CircleAlert,
    box: "border-rose-200 bg-rose-50",
    tile: "bg-rose-600 text-white",
  },
  warning: {
    icon: TriangleAlert,
    box: "border-amber-200 bg-amber-50",
    tile: "bg-amber-400 text-zinc-950",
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
  actions?: ReactNode;
}

export default function InlineAlert({
  tone,
  title,
  actions,
  children,
  className,
  ...props
}: InlineAlertProps) {
  const { icon: Icon, box, tile } = TONES[tone];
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
