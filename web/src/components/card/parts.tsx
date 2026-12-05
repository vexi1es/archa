// Small building blocks of the patch card, in the pitch-deck language: a small caps label in Deep Forest
// over each section, calm key–value rows on hairlines, the priority badge and the persistence pill.
import { useId, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { BadgeCheck, CircleDashed } from 'lucide-react';
import type { Level, PatchProps } from '@/api/types';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { PRIORITY } from '@/lib/colors';
import { DUR, EASE_OUT } from '@/lib/motion';
import { cn } from '@/lib/utils';

/**
 * Motion props for the i-th row of a list: fades in and rises 6 px, 35 ms after the row above (capped, so a
 * long list never waits). Rows keep their keys across patches, so a re-render never plays it again.
 */
export function rise(i = 0) {
  return {
    initial: { opacity: 0, y: 6 },
    animate: { opacity: 1, y: 0 },
    transition: { duration: DUR.panel, ease: EASE_OUT, delay: Math.min(i, 8) * 0.035 },
  };
}

/** A card section: small caps label in Deep Forest, content below; whitespace separates the sections. */
export function Section({
  title,
  children,
  className,
  aside,
  tour,
}: {
  /** data-tour name: the tour's spotlight and the video's overlay rings find the section by it */
  tour?: string;
  title: ReactNode;
  children: ReactNode;
  className?: string;
  /** optional short note on the label's line, right-aligned (one line, never wraps) */
  aside?: ReactNode;
}) {
  const id = useId();
  return (
    <section data-tour={tour} aria-labelledby={id} className={cn('pt-7 first:pt-5', className)}>
      <div className="mb-3 flex h-4 min-w-0 items-center gap-3">
        <h3
          id={id}
          className="caps line min-w-0 flex-1 text-forest"
          title={typeof title === 'string' ? title : undefined}
        >
          {title}
        </h3>
        {aside ? <div className="flex shrink-0 items-center">{aside}</div> : null}
      </div>
      {children}
    </section>
  );
}

export interface Fact {
  label: string;
  value: ReactNode;
}

/**
 * Key–value rows on hairlines: the label quiet on the left, the value on the right; both stay on one line.
 * The label keeps its own width, so the value gets all the rest (a centre's coordinates need ~190 px).
 */
export function Facts({ rows, className }: { rows: Fact[]; className?: string }) {
  return (
    <dl className={cn('flex flex-col', className)}>
      {rows.map((r, i) => (
        <motion.div
          key={r.label}
          {...rise(i)}
          className="flex h-8 min-w-0 items-center gap-3 border-t border-ink/[0.07] text-[13.5px] leading-5 first:border-t-0"
        >
          <dt className="line max-w-[50%] shrink-0 text-ink-3" title={r.label}>
            {r.label}
          </dt>
          <dd className="line min-w-0 flex-1 text-right text-ink">{r.value}</dd>
        </motion.div>
      ))}
    </dl>
  );
}

/** Signal-strength glyph: 1–3 of 3 bars filled (Low / Medium / High). The level is also written next to it. */
export function PriorityGlyph({ bars, className }: { bars: 1 | 2 | 3; className?: string }) {
  return (
    <svg viewBox="0 0 14 12" className={cn('h-3 w-3.5 shrink-0', className)} aria-hidden>
      {[0, 1, 2].map((i) => {
        const h = 4 + i * 4;
        return (
          <rect
            key={i}
            x={i * 5}
            y={12 - h}
            width={3.5}
            height={h}
            rx={1.25}
            fill="currentColor"
            opacity={i < bars ? 1 : 0.25}
          />
        );
      })}
    </svg>
  );
}

const BADGE: Record<Level, string> = {
  High: 'bg-signal text-ink',
  Medium: 'bg-sage text-ink',
  Low: 'border border-ink/25 text-ink-2',
};

/** Priority as the deck draws a highlight: High is a Signal Lime pill, Medium a sage pill, Low an outline. */
export function PriorityBadge({ level, className }: { level: Level | null; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex h-7 shrink-0 items-center gap-2 rounded-full px-3 transition-colors duration-(--duration-panel)',
        level ? BADGE[level] : 'border border-dashed border-ink/25 text-ink-3',
        className,
      )}
    >
      {level ? <PriorityGlyph bars={PRIORITY[level]?.bars ?? 1} /> : null}
      <span className="caps whitespace-nowrap">{level ? `${level} priority` : 'Priority not set'}</span>
    </span>
  );
}

/**
 * What each persistence state means, in the team's wording. "Unconfirmed" is not only the 2025 losses
 * (no later summer yet): an earlier loss whose drop did not hold the next summer is unconfirmed too.
 */
const PERSISTENCE_TIP = {
  confirmed: 'Bare in the summer after the loss as well',
  unconfirmed: 'Seen in one summer only, not confirmed yet',
} as const;

/** Persistence of the loss in later summers: a small pill (sage when confirmed), its meaning in a tooltip. */
export function Persistence({ value }: { value: PatchProps['persistence'] }) {
  const confirmed = value === 'confirmed';
  const Icon = confirmed ? BadgeCheck : CircleDashed;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          tabIndex={0}
          className={cn(
            'flex h-6 shrink-0 items-center gap-1 rounded-full pr-2.5 pl-2 text-[12px] leading-none font-bold whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring',
            confirmed ? 'bg-sage text-forest' : 'border border-ink/20 text-ink-3',
          )}
        >
          <Icon className="size-3.5" aria-hidden />
          {confirmed ? 'Persistent' : 'Not confirmed yet'}
        </span>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="max-w-[260px]">
        {confirmed ? PERSISTENCE_TIP.confirmed : PERSISTENCE_TIP.unconfirmed}
      </TooltipContent>
    </Tooltip>
  );
}
