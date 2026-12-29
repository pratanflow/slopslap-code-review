"use client";

/**
 * @author: @kokonutui
 * @description: Promise Toast
 * @version: 1.1.0
 * @license: MIT
 * @website: https://kokonutui.com
 * @github: https://github.com/kokonut-labs/kokonutui
 *
 * Local changes: one toast that shows a state from outside, instead of a stack that runs promises. It grows with its
 * content, has a row of buttons, and stays until somebody closes it, because it asks for something. The bar at the
 * bottom takes a number. Undo, the timer, and the drawn status icon are gone.
 */

import { X } from "lucide-react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import type { ReactNode } from "react";

const EASE_OUT = [0.23, 1, 0.32, 1] as const;
const ENTER = { type: "spring", stiffness: 380, damping: 34 } as const;

/** The corner of the screen where a toast lands. Only the toast itself catches the pointer. */
export function ToastArea({ children }: { children: ReactNode }) {
  return (
    <MotionConfig reducedMotion="user">
      <section
        aria-label="Notifications"
        className="pointer-events-none fixed inset-x-3 bottom-3 z-40 sm:right-5 sm:bottom-5 sm:left-auto sm:w-[23rem]"
      >
        <AnimatePresence>{children}</AnimatePresence>
      </section>
    </MotionConfig>
  );
}

interface ToastProps {
  icon: ReactNode;
  title: ReactNode;
  /** An alert interrupts a screen reader, a status waits. */
  role: "alert" | "status";
  children?: ReactNode;
  /** Below the text. Changes here are not read out. */
  details?: ReactNode;
  actions?: ReactNode;
  /** From 0 to 1. */
  progress?: number;
  closeLabel: string;
  onClose: () => void;
}

export function Toast({
  icon,
  title,
  role,
  children,
  details,
  actions,
  progress,
  closeLabel,
  onClose,
}: ToastProps) {
  return (
    <motion.div
      animate={{ y: 0, opacity: 1 }}
      className="pointer-events-auto relative overflow-hidden rounded-2xl border border-zinc-200 bg-white p-3.5 text-zinc-900 shadow-[0_10px_30px_rgb(0_0_0/0.18)]"
      exit={{
        y: 10,
        opacity: 0,
        scale: 0.97,
        transition: { duration: 0.15, ease: EASE_OUT },
      }}
      initial={{ y: 48, opacity: 0 }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          onClose();
        }
      }}
      transition={ENTER}
    >
      <div className="flex gap-3">
        <span
          aria-hidden="true"
          className="flex size-8 shrink-0 items-center justify-center"
        >
          {icon}
        </span>
        <div className="min-w-0 flex-1 pt-1">
          <div className="pr-7" role={role}>
            <p className="font-medium text-[14px] leading-6">{title}</p>
            {children && (
              <div className="text-[13px] text-zinc-600">{children}</div>
            )}
          </div>
          {details}
          {actions && (
            <div className="flex flex-wrap items-center gap-2 pt-3">
              {actions}
            </div>
          )}
        </div>
      </div>
      <button
        aria-label={closeLabel}
        className="absolute top-3 right-3 flex size-7 items-center justify-center rounded-full text-zinc-500 outline-hidden transition-colors hover:bg-zinc-100 hover:text-zinc-900 focus-visible:ring-2 focus-visible:ring-zinc-400"
        onClick={onClose}
        type="button"
      >
        <X aria-hidden="true" className="size-3.5" />
      </button>
      {progress !== undefined && (
        <motion.span
          animate={{ scaleX: progress }}
          aria-hidden="true"
          className="absolute inset-x-0 bottom-0 h-[3px] origin-left bg-primary"
          initial={false}
          transition={{ duration: 0.3, ease: "easeOut" }}
        />
      )}
    </motion.div>
  );
}
