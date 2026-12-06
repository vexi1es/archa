// The one segmented control (audit/v2 SPEC §2.8): a radio group with roving focus and a black thumb (ink pill,
// ivory text, deck slide 06) that glides between options on the PILL spring via `layoutId`.
// Track: rounded-full, 3 px inset; on paper `bg-surface-2`, on the map `elev-1`.
// Sizes: md 36 px (items 30 px) · sm 32 px (items 26 px). Item text: text-small semibold, ink-2 → ink on hover.
// `shape` is the older name: shape="pill" means surface="map", shape="box" means surface="paper".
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
  size = 'md',
  surface,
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
  /** older name for the surface: "pill" = on the map, "box" = on paper */
  shape?: 'box' | 'pill';
  /** md 36 px, sm 32 px */
  size?: 'md' | 'sm';
  /** paper (bg-surface-2 track) or map (elev-1 track); defaults from `shape` */
  surface?: 'paper' | 'map';
  /** decorative content before the options (an icon) */
  prefix?: ReactNode;
}) {
  const onMap = (surface ?? (shape === 'pill' ? 'map' : 'paper')) === 'map';
  const sm = size === 'sm';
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
        'flex shrink-0 items-center gap-0.5 rounded-full p-[3px]',
        // phones: 44 px targets (team, round 5)
        sm ? 'h-8 max-sm:h-11' : 'h-9 max-sm:h-11',
        onMap ? 'elev-1' : 'bg-surface-2',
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
              'relative h-full rounded-full text-small font-semibold whitespace-nowrap transition-colors duration-(--duration-hover) outline-none focus-visible:ring-2 focus-visible:ring-forest focus-visible:ring-offset-1 focus-visible:ring-offset-surface',
              sm ? 'px-2.5' : 'px-3',
              active ? 'text-bg' : 'text-ink-2 hover:text-ink',
            )}
          >
            {active ? (
              <motion.span
                layoutId={layoutId}
                className="absolute inset-0 rounded-full bg-ink"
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
