import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/lib/utils';

const LOOK =
  'mt-1.5 w-full rounded-xl border border-zinc-300 bg-white px-3 text-sm outline-none placeholder:text-zinc-500 focus-visible:ring-2 focus-visible:ring-zinc-400 disabled:opacity-60';

interface Props {
  label: string;
  hint?: ReactNode;
}

export function Field({ label, hint, className, ...props }: Props & ComponentProps<'input'>) {
  return (
    <label className={cn('block', className)}>
      <span className="text-sm font-medium">{label}</span>
      <input autoComplete="off" {...props} className={cn(LOOK, 'h-10')} />
      {hint && <span className="mt-1 block text-[13px] text-zinc-600">{hint}</span>}
    </label>
  );
}

export function TextField({ label, hint, className, ...props }: Props & ComponentProps<'textarea'>) {
  return (
    <label className={cn('block', className)}>
      <span className="text-sm font-medium">{label}</span>
      <textarea autoComplete="off" spellCheck={false} {...props} className={cn(LOOK, 'min-h-28 py-2 font-mono text-xs')} />
      {hint && <span className="mt-1 block text-[13px] text-zinc-600">{hint}</span>}
    </label>
  );
}
