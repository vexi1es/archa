// Small radio switch with a sliding active background (ink pill, ivory text).
// `shape="pill"` is the rounded glass version used on top of the map.
import type { KeyboardEvent, ReactNode } from 'react';
import { motion } from 'motion/react';
import { PILL } from '@/lib/motion';
import { cn } from '@/lib/utils';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  /** spoken name when the visible label is short, e.g. "True colour 2018" for "2018" */
  ariaLabel?: string;
  /** tooltip text */
  title?: string;
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  layoutId,
  className,
  shape = 'box',
  prefix,
}: {
  value: T;
  options: readonly SegmentedOption<T>[];
  onChange: (v: T) => void;
  /** accessible name of the group */
  label: string;
  /** unique per instance: drives the sliding background */
  layoutId: string;
  className?: string;
  shape?: 'box' | 'pill';
  /** decorative content before the options (an icon) */
  prefix?: ReactNode;
}) {
  const pill = shape === 'pill';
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
      className={cn(
        'flex shrink-0 items-center border bg-paper',
        // phones: 44 px targets
        pill ? 'h-9 gap-0.5 rounded-full p-1 max-sm:h-11' : 'h-8 rounded-lg p-0.5 max-sm:h-11',
        className,
      )}
    >
      {prefix}
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={o.ariaLabel}
            title={o.title}
            data-value={o.value}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(o.value)}
            className={cn(
              // focus lands on the checked option, which is the ink pill: a paper gap keeps the ring readable
              'relative h-full font-semibold whitespace-nowrap transition-colors duration-(--duration-hover) outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-paper',
              pill ? 'rounded-full px-3 text-[13.5px]' : 'rounded-md px-2.5 text-[12px]',
              active ? 'text-ivory' : 'text-ink-2 hover:text-ink',
            )}
          >
            {active ? (
              <motion.span
                layoutId={layoutId}
                className={cn('absolute inset-0 bg-ink', pill ? 'rounded-full' : 'rounded-md')}
                // the one spring for every pill: no bounce, and a second click mid-glide carries on from where it is
                transition={PILL}
              />
            ) : null}
            <span className="relative">{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}
