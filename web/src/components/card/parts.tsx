// Small building blocks of the site card (SPEC v2 §2.8, DECISIONS 06:55 §2): a sentence-case title over each
// section (text-body, semibold, ink; no caps eyebrows, critic CR-08), 12 px to its content, 24 px and a hairline
// between sections; calm key–value rows on hairlines; the priority badge (header only) and the persistence mark.
// Inside the card only text-body, text-small and text-caption (+ the header's key number in text-title).
import { useId, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { CircleCheck, CircleDashed } from 'lucide-react';
import type { Level, PatchProps } from '@/api/types';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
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

/** Divider between two blocks of the card: 24 px, a 1 px line, 24 px (the first block has none). */
export const SECTION_GAP = 'mt-6 border-t border-line pt-6 first:mt-0 first:border-t-0';

/** A card section: sentence-case title, 12 px, the content; a hairline and 24 px above every next one. */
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
  /** optional short note or action on the label's line, right-aligned (one line, never wraps) */
  aside?: ReactNode;
}) {
  const id = useId();
  return (
    <section data-tour={tour} aria-labelledby={id} className={cn(SECTION_GAP, 'first:pt-4', className)}>
      <div className="mb-3 flex h-5 min-w-0 items-center gap-3">
        <h3 id={id} className="line min-w-0 flex-1 text-body font-semibold text-ink" title={typeof title === 'string' ? title : undefined}>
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
  /** optional 16 px icon before the label (e.g. the shield of a protected area) */
  icon?: ReactNode;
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
          className="flex h-8 min-w-0 items-center gap-3 border-t border-line text-small first:border-t-0"
        >
          <dt className="flex max-w-[50%] shrink-0 items-center gap-1.5 text-ink-3" title={r.label}>
            {r.icon}
            <span className="line">{r.label}</span>
          </dt>
          <dd className="line min-w-0 flex-1 text-right text-ink">{r.value}</dd>
        </motion.div>
      ))}
    </dl>
  );
}

/** SPEC §2.8 badge: High = Signal Lime, Medium = sage, Low = an outline; always the word, sentence case. */
const BADGE: Record<Level, string> = {
  High: 'bg-accent text-ink',
  Medium: 'bg-surface-2 text-ink',
  Low: 'border border-line-strong text-ink-2',
};

/** The priority badge of the card header: "High priority" (one badge per row, never caps). */
export function PriorityBadge({ level, className }: { level: Level | null; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex h-6 shrink-0 items-center rounded-full px-2.5 text-caption font-semibold whitespace-nowrap',
        level ? BADGE[level] : 'border border-dashed border-line-strong text-ink-3',
        className,
      )}
    >
      {level ? `${level} priority` : 'Priority not set'}
    </span>
  );
}

/**
 * What each persistence state means, in the team's wording. "Unconfirmed" is not only the 2025 losses
 * (no later summer yet): an earlier loss whose drop did not hold the next summer is unconfirmed too.
 */
const PERSISTENCE_TIP = {
  confirmed: 'Bare in the summer after the loss as well',
  unconfirmed: 'Seen bare in one summer only: no later summer confirms it yet',
} as const;

/**
 * Persistence of the loss in later summers: plain text with a 14 px mark (not a pill), its meaning in a tooltip.
 * Words: "Still bare" / "One summer only" (DECISIONS 06:55 §1).
 */
export function Persistence({ value }: { value: PatchProps['persistence'] }) {
  const confirmed = value === 'confirmed';
  const Icon = confirmed ? CircleCheck : CircleDashed;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          tabIndex={0}
          className={cn(
            'flex h-6 shrink-0 items-center gap-1 rounded-md text-small whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring',
            confirmed ? 'text-ink-2' : 'text-ink-3',
          )}
        >
          <Icon className={cn('size-3.5', confirmed ? 'text-forest' : 'text-ink-3')} aria-hidden />
          {confirmed ? 'Still bare' : 'One summer only'}
        </span>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="max-w-[260px]">
        {confirmed ? PERSISTENCE_TIP.confirmed : PERSISTENCE_TIP.unconfirmed}
      </TooltipContent>
    </Tooltip>
  );
}
