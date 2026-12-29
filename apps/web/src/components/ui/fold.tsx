import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

interface Props {
  title: ReactNode;
  children: ReactNode;
  className?: string;
}

/** Hides what few people need, behind one line. */
export function Fold({ title, children, className }: Props) {
  return (
    <details className={cn('group/fold text-sm', className)}>
      <summary className="flex w-fit cursor-pointer list-none items-center gap-1 rounded text-zinc-600 outline-none hover:text-zinc-900 focus-visible:ring-2 focus-visible:ring-zinc-400 [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden className="size-4 shrink-0 transition-transform group-open/fold:rotate-90" />
        {title}
      </summary>
      <div className="mt-4">{children}</div>
    </details>
  );
}
