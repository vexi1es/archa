// Small building blocks of the patch card.
import { useId, type ReactNode } from 'react';
import { BadgeCheck, CircleDashed } from 'lucide-react';
import type { PatchProps } from '@/api/types';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

/** A card section: bold heading, content below. Sections are separated by a hairline. */
export function Section({
  title,
  children,
  className,
}: {
  title: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={cn('border-t py-4 first:border-t-0 first:pt-3.5', className)}>
      <h3 id={id} className="mb-2.5 text-sm leading-5 font-bold text-ivory">
        {title}
      </h3>
      {children}
    </section>
  );
}

export interface Fact {
  label: string;
  value: ReactNode;
}

/** Two-column definition list; values stay on one line. */
export function Facts({ rows, className }: { rows: Fact[]; className?: string }) {
  return (
    <dl className={cn('grid grid-cols-[minmax(6.75rem,auto)_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-[13px] leading-5', className)}>
      {rows.map((r) => (
        <div key={r.label} className="contents">
          <dt className="line text-satellite">{r.label}</dt>
          <dd className="line min-w-0 text-ivory">{r.value}</dd>
        </div>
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
            rx={1}
            fill="currentColor"
            opacity={i < bars ? 1 : 0.22}
          />
        );
      })}
    </svg>
  );
}

/** Persistence of the loss in later summers: icon + word, the full term in a tooltip. */
export function Persistence({ value }: { value: PatchProps['persistence'] }) {
  const confirmed = value === 'confirmed';
  const Icon = confirmed ? BadgeCheck : CircleDashed;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          tabIndex={0}
          className="flex shrink-0 items-center gap-1 rounded-sm text-[12px] font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
        >
          <Icon className={cn('size-3.5', confirmed ? 'text-signal' : 'text-satellite')} aria-hidden />
          <span className={confirmed ? 'text-ivory' : 'text-satellite'}>{confirmed ? 'Persistent' : 'Unconfirmed'}</span>
        </span>
      </TooltipTrigger>
      <TooltipContent side="bottom">{confirmed ? 'Persistence: confirmed' : 'Persistence: unconfirmed'}</TooltipContent>
    </Tooltip>
  );
}
