'use client';

import { Check, ChevronsUpDown, Search } from 'lucide-react';
import { Popover } from 'radix-ui';
import { type KeyboardEvent, useId, useState } from 'react';
import { cn } from '@/lib/utils';

export interface Option {
  id: string;
  name: string;
  note?: string;
}

interface Props {
  label: string;
  searchLabel: string;
  options: Option[];
  value?: string;
  onValueChange: (id: string) => void;
  disabled?: boolean;
}

/** A list with a search. Only its options can be chosen. */
export function Combobox({ label, searchLabel, options, value, onValueChange, disabled }: Props) {
  const id = useId();
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [active, setActive] = useState(0);
  const selected = options.find((option) => option.id === value);
  const words = search.toLowerCase().split(/\s+/);
  const shown = options.filter((option) => {
    const text = `${option.id} ${option.name} ${option.note ?? ''}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });

  function handleOpen(willOpen: boolean) {
    setIsOpen(willOpen);
    setSearch('');
    setActive(Math.max(0, options.findIndex((option) => option.id === value)));
  }
  function choose(option?: Option) {
    if (!option) return;
    onValueChange(option.id);
    setIsOpen(false);
  }
  function handleKeyDown(event: KeyboardEvent) {
    const next = { ArrowDown: active + 1, ArrowUp: active - 1 }[event.key];
    if (next === undefined && event.key !== 'Enter') return;
    // Enter must not send the form around it.
    event.preventDefault();
    if (next === undefined) choose(shown[active]);
    else setActive(Math.min(Math.max(next, 0), shown.length - 1));
  }

  return (
    <Popover.Root open={isOpen} onOpenChange={handleOpen}>
      <span id={`${id}-label`} className="text-sm font-medium">
        {label}
      </span>
      <Popover.Trigger
        disabled={disabled}
        aria-labelledby={`${id}-label ${id}-value`}
        className="mt-1.5 flex h-11 w-full items-center gap-2 rounded-xl border border-zinc-300 bg-white px-3 text-left text-sm outline-none transition-colors hover:border-zinc-400 focus-visible:ring-2 focus-visible:ring-zinc-400 disabled:opacity-60"
      >
        <span id={`${id}-value`} className={cn('min-w-0 flex-1 truncate', !selected && 'text-zinc-500')}>
          {selected?.name ?? 'Choose…'}
        </span>
        <ChevronsUpDown aria-hidden className="size-4 shrink-0 text-zinc-400" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={6}
          className="z-50 w-(--radix-popover-trigger-width) overflow-hidden rounded-xl bg-white text-zinc-900 shadow-xl ring-1 ring-black/[0.12]"
        >
          <div className="flex items-center gap-2 border-b border-black/[0.08] px-3">
            <Search aria-hidden className="size-4 shrink-0 text-zinc-400" />
            <input
              role="combobox"
              aria-expanded
              aria-controls={`${id}-list`}
              aria-activedescendant={shown[active] && `${id}-${active}`}
              aria-label={searchLabel}
              placeholder={searchLabel}
              autoComplete="off"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setActive(0);
              }}
              onKeyDown={handleKeyDown}
              className="h-11 w-full bg-transparent text-sm outline-none placeholder:text-zinc-500"
            />
          </div>
          <div id={`${id}-list`} role="listbox" aria-label={label} className="max-h-72 overflow-y-auto p-1">
            {shown.map((option, index) => (
              <div
                key={option.id}
                id={`${id}-${index}`}
                ref={index === active ? (element) => element?.scrollIntoView({ block: 'nearest' }) : undefined}
                role="option"
                aria-selected={option.id === value}
                onClick={() => choose(option)}
                onPointerMove={() => index !== active && setActive(index)}
                className={cn('flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-sm', index === active && 'bg-zinc-100')}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{option.name}</span>
                  {option.note && <span className="block truncate text-[12.5px] text-zinc-600">{option.note}</span>}
                </span>
                {option.id === value && <Check aria-hidden className="size-4 shrink-0" />}
              </div>
            ))}
            {shown.length === 0 && <p className="px-2.5 py-2 text-sm text-zinc-600">Nothing has this name.</p>}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
