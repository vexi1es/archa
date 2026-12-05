// Small radio switch with a sliding active background (same motion as the district switch).
import type { KeyboardEvent } from 'react';
import { motion } from 'motion/react';
import { DUR, EASE_OUT } from '@/lib/motion';
import { cn } from '@/lib/utils';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  /** spoken name when the visible label is short, e.g. "True colour 2018" for "2018" */
  ariaLabel?: string;
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  layoutId,
  className,
}: {
  value: T;
  options: readonly SegmentedOption<T>[];
  onChange: (v: T) => void;
  /** accessible name of the group */
  label: string;
  /** unique per instance: drives the sliding background */
  layoutId: string;
  className?: string;
}) {
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = options.findIndex((o) => o.value === value);
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step || i < 0) return;
    e.preventDefault();
    const next = options[(i + step + options.length) % options.length];
    onChange(next.value);
    const btn = e.currentTarget.querySelector<HTMLButtonElement>(`[data-value="${CSS.escape(next.value)}"]`);
    btn?.focus();
  };

  return (
    <div
      role="radiogroup"
      aria-label={label}
      onKeyDown={onKeyDown}
      className={cn('flex h-8 shrink-0 items-center rounded-lg border bg-panel p-0.5', className)}
    >
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={o.ariaLabel}
            data-value={o.value}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(o.value)}
            className={cn(
              'relative h-full rounded-md px-2.5 text-[12.5px] font-semibold whitespace-nowrap transition-colors duration-(--duration-hover) outline-none focus-visible:ring-2 focus-visible:ring-ring/60',
              active ? 'text-obsidian' : 'text-satellite hover:text-ivory',
            )}
          >
            {active ? (
              <motion.span
                layoutId={layoutId}
                className="absolute inset-0 rounded-md bg-ivory"
                transition={{ duration: DUR.panel, ease: EASE_OUT }}
              />
            ) : null}
            <span className="relative">{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}
