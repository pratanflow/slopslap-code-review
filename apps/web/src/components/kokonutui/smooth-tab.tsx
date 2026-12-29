"use client";

/**
 * @author: @dorianbaffier
 * @description: Swipe Tabs
 * @version: 2.0.0
 * @date: 2026-10-14
 * @license: MIT
 * @website: https://kokonutui.com
 * @github: https://github.com/kokonut-labs/kokonutui
 *
 * Local changes: only the tab list with its sliding indicator, lower and with smaller corners. The panel is a plain child, so that its text can be
 * selected and its height follows the content.
 */

import { animate, useMotionValue } from "motion/react";
import {
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
} from "react";
import { cn } from "@/lib/utils";

export interface SmoothTabItem {
  id: string;
  title: string;
  count?: number;
}

interface SmoothTabProps {
  items: SmoothTabItem[];
  value: string;
  onValueChange: (id: string) => void;
  /** Accessible name for the tab list. */
  label: string;
  /** The content of the selected tab. */
  children: ReactNode;
}

const SPRING = { type: "spring", stiffness: 420, damping: 38 } as const;

interface TabRect {
  left: number;
  width: number;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** The indicator at a fractional tab position. */
function indicatorRect(rects: TabRect[], position: number): TabRect | null {
  const last = rects.length - 1;
  const p = Math.min(Math.max(position, 0), last);
  const a = rects[Math.floor(p)];
  const b = rects[Math.ceil(p)];
  if (!(a && b)) {
    return null;
  }
  const t = p - Math.floor(p);
  return { left: lerp(a.left, b.left, t), width: lerp(a.width, b.width, t) };
}

const TAB =
  "flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1 font-medium text-[13px]";

export default function SmoothTab({
  items,
  value,
  onValueChange,
  label,
  children,
}: SmoothTabProps) {
  const id = useId();
  const selected = Math.max(
    items.findIndex((item) => item.id === value),
    0
  );
  const position = useMotionValue(selected);
  const listRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const rects = useRef<TabRect[]>([]);
  const width = useRef(0);

  const paint = useCallback((p: number) => {
    const rect = indicatorRect(rects.current, p);
    if (overlayRef.current && rect) {
      const right = width.current - rect.left - rect.width;
      overlayRef.current.style.clipPath = `inset(4px ${right}px 4px ${rect.left}px round 6px)`;
    }
  }, []);

  // Measure before paint, and again when a count or the font changes a width.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) {
      return;
    }
    const measure = () => {
      width.current = list.offsetWidth;
      rects.current = tabRefs.current.map((tab) => ({
        left: tab?.offsetLeft ?? 0,
        width: tab?.offsetWidth ?? 0,
      }));
      paint(position.get());
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    const unsubscribe = position.on("change", paint);
    return () => {
      observer.disconnect();
      unsubscribe();
    };
  }, [paint, position]);

  useEffect(() => {
    const isReduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;
    if (isReduced) {
      position.jump(selected);
      return;
    }
    const animation = animate(position, selected, SPRING);
    return () => animation.stop();
  }, [position, selected]);

  const handleKeyDown = (event: KeyboardEvent, index: number) => {
    const next = {
      ArrowRight: (index + 1) % items.length,
      ArrowLeft: (index - 1 + items.length) % items.length,
      Home: 0,
      End: items.length - 1,
    }[event.key];
    const item = next === undefined ? undefined : items[next];
    if (next === undefined || !item) {
      return;
    }
    event.preventDefault();
    tabRefs.current[next]?.focus();
    onValueChange(item.id);
  };

  return (
    <div className="flex flex-col gap-4">
      {/* More tabs than fit: the list scrolls sideways inside its pill. */}
      <div className="max-w-full self-start overflow-x-auto rounded-lg [scrollbar-width:none]">
        <div
          aria-label={label}
          className="relative inline-flex rounded-lg bg-zinc-200/60 p-1 align-top"
          ref={listRef}
          role="tablist"
        >
          {items.map((item, index) => (
            <button
              aria-controls={`${id}-panel`}
              aria-selected={index === selected}
              className={cn(
                TAB,
                "text-zinc-600 outline-none transition-colors duration-150 hover:text-zinc-900 focus-visible:ring-2 focus-visible:ring-zinc-400"
              )}
              id={`${id}-${item.id}`}
              key={item.id}
              onClick={() => onValueChange(item.id)}
              onKeyDown={(event) => handleKeyDown(event, index)}
              ref={(element) => {
                tabRefs.current[index] = element;
              }}
              role="tab"
              tabIndex={index === selected ? 0 : -1}
              type="button"
            >
              {item.title}
              {item.count !== undefined && (
                <span className="tabular-nums opacity-60">{item.count}</span>
              )}
            </button>
          ))}
          {/* The same labels in the active color, clipped to the indicator. */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 flex bg-zinc-900 p-1 text-white"
            ref={overlayRef}
            style={{ clipPath: "inset(0 100% 0 0)" }}
          >
            {items.map((item) => (
              <span className={TAB} key={item.id}>
                {item.title}
                {item.count !== undefined && (
                  <span className="tabular-nums opacity-60">{item.count}</span>
                )}
              </span>
            ))}
          </div>
        </div>
      </div>
      <div
        aria-labelledby={`${id}-${items[selected]?.id}`}
        id={`${id}-panel`}
        role="tabpanel"
      >
        {children}
      </div>
    </div>
  );
}
