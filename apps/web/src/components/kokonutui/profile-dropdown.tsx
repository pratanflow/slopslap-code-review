"use client";

/**
 * @author: @dorianbaffier
 * @description: Account Menu
 * @version: 2.0.0
 * @date: 2026-10-14
 * @license: MIT
 * @website: https://kokonutui.com
 * @github: https://github.com/kokonut-labs/kokonutui
 *
 * Local changes: one account with links and "Sign out". It draws only initials, because the original can send the name
 * to a service that draws faces. Status, theme, and account switching are gone.
 */

import { ChevronsUpDown, LogOut } from "lucide-react";
import {
  animate,
  motion,
  type Transition,
  useMotionTemplate,
  useMotionValue,
  useReducedMotion,
} from "motion/react";
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { cn } from "@/lib/utils";

interface ProfileDropdownProps {
  name: string;
  items: { label: string; icon: ReactNode; href: string }[];
  onSignOut: () => void;
}

const PANEL_WIDTH = 224;
const SPRING: Transition = { type: "spring", duration: 0.3, bounce: 0 };
const INSTANT: Transition = { duration: 0 };
const ITEM =
  "flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left text-sm text-zinc-700 outline-none transition-colors duration-100 hover:bg-zinc-100 focus:bg-zinc-100 focus:text-zinc-950 [&_svg]:size-4 [&_svg]:text-zinc-500";

function initialsOf(name: string) {
  return name
    .split(/[\s-]+/)
    .slice(0, 2)
    .map((part) => [...part][0] ?? "")
    .join("")
    .toUpperCase();
}

function Identity({ name }: { name: string }) {
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2.5">
      <span
        aria-hidden="true"
        className="grid size-7 shrink-0 place-items-center rounded-full bg-zinc-900 font-medium text-[10px] text-white tracking-wide"
      >
        {initialsOf(name)}
      </span>
      <span className="truncate font-medium text-sm text-zinc-900" title={name}>
        {name}
      </span>
    </span>
  );
}

export default function ProfileDropdown({ name, items, onSignOut }: ProfileDropdownProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const isReduced = useReducedMotion() === true;
  const wrapperRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  // The menu grows out of the trigger's own rectangle.
  const width = useMotionValue(0);
  const height = useMotionValue(0);
  const clipPath = useMotionTemplate`inset(0px 0px calc(100% - ${height}px) calc(100% - ${width}px) round 16px)`;

  useLayoutEffect(() => {
    const trigger = triggerRef.current;
    const panel = panelRef.current;
    if (!(open && trigger && panel)) {
      return;
    }
    width.jump(trigger.offsetWidth);
    height.jump(trigger.offsetHeight);
    const transition = isReduced ? INSTANT : SPRING;
    animate(width, PANEL_WIDTH, transition);
    animate(height, panel.offsetHeight, transition);
    panel.querySelector<HTMLElement>("[role=menuitem]")?.focus({ preventScroll: true });
  }, [open, isReduced, width, height]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const handlePress = (event: PointerEvent) => {
      if (!wrapperRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", handlePress, true);
    return () => document.removeEventListener("pointerdown", handlePress, true);
  }, [open]);

  const close = () => {
    setOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      close();
      return;
    }
    const entries = [
      ...(panelRef.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? []),
    ];
    const index = entries.indexOf(document.activeElement as HTMLElement);
    const next = {
      ArrowDown: (index + 1) % entries.length,
      ArrowUp: (index - 1 + entries.length) % entries.length,
      Home: 0,
      End: entries.length - 1,
    }[event.key];
    if (next !== undefined) {
      event.preventDefault();
      entries[next]?.focus();
    }
  };

  return (
    <div className={cn("relative", open && "z-50")} ref={wrapperRef}>
      <button
        aria-controls={open ? id : undefined}
        aria-expanded={open}
        aria-haspopup="menu"
        className="flex max-w-56 items-center gap-2 rounded-2xl border border-zinc-200 bg-white p-1.5 pr-2.5 text-left outline-none transition-colors duration-150 hover:border-zinc-300 focus-visible:ring-2 focus-visible:ring-zinc-400"
        onClick={() => setOpen(true)}
        ref={triggerRef}
        type="button"
      >
        <Identity name={name} />
        <ChevronsUpDown aria-hidden="true" className="size-4 shrink-0 text-zinc-400" />
      </button>
      {open && (
        <div
          className="absolute top-0 right-0 drop-shadow-xl"
          style={{ width: PANEL_WIDTH }}
        >
          <motion.div
            className="rounded-2xl border border-zinc-200 bg-white"
            onKeyDown={handleKeyDown}
            ref={panelRef}
            style={{ clipPath }}
          >
            <div className="flex border-zinc-100 border-b p-2.5">
              <Identity name={name} />
            </div>
            <div aria-label={name} className="p-1.5" id={id} role="menu">
              {items.map(({ label, icon, href }) => (
                <a className={ITEM} href={href} key={label} role="menuitem" tabIndex={-1}>
                  {icon}
                  {label}
                </a>
              ))}
              <button
                className={ITEM}
                onClick={() => {
                  close();
                  onSignOut();
                }}
                role="menuitem"
                tabIndex={-1}
                type="button"
              >
                <LogOut aria-hidden="true" />
                Sign out
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </div>
  );
}
