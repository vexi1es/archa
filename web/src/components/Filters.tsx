// Filter controls shared with the export dialog: loss years (range) and presumed cause.
// On the Map screen the same filters live in the year bars (ForestTimeline) and the cause rows (CausePanel).
// They all write to the one UI store, so the map, the Loss sites list, the headline and the export agree.
import { Slider } from 'radix-ui';
import { Check } from 'lucide-react';
import { CAUSE_GROUPS, CAUSE_GROUP_ORDER, GROUP_CLASS } from '@/lib/colors';
import { formatPeriod, formatSummers } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useUi } from '@/store/ui';

/** Loss years `from…to`, both inclusive; the same period goes to the export (brief v1.1 §3.1). */
export function PeriodFilter({ years, idPrefix = 'filters' }: { years: readonly number[]; idPrefix?: string }) {
  const period = useUi((s) => s.period);
  const setPeriod = useUi((s) => s.setPeriod);
  const min = Math.min(...years);
  const max = Math.max(...years);
  const span = Math.max(1, max - min);
  const labelId = `${idPrefix}-period-label`;

  return (
    <div className="mt-4">
      <div className="flex items-baseline justify-between gap-3">
        <h3 id={labelId} className="text-body font-semibold text-ink">
          Loss years
        </h3>
        {/* the brief's form on one line: "Loss years 2021–2025 (summers 2020→2025)" */}
        <span className="num line text-body font-semibold text-ink" aria-live="polite">
          {formatPeriod(period)}{' '}
          <span className="text-caption font-normal text-ink-3">(summers {formatSummers(period)})</span>
        </span>
      </div>
      <Slider.Root
        aria-labelledby={labelId}
        className="relative mt-3 flex h-5 touch-none items-center select-none"
        min={min}
        max={max}
        step={1}
        minStepsBetweenThumbs={0}
        value={[period.from, period.to]}
        onValueChange={([from, to]) => {
          if (from !== period.from || to !== period.to) setPeriod({ from, to });
        }}
      >
        <Slider.Track className="relative h-1.5 grow overflow-hidden rounded-full bg-ink/10">
          <Slider.Range className="absolute h-full rounded-full bg-forest" />
        </Slider.Track>
        {(['From', 'To'] as const).map((label) => (
          <Slider.Thumb
            key={label}
            aria-label={`${label} year`}
            // focus: a paper gap, then a solid Deep Forest ring (≥ 3:1 on the sage panel; lime was ~1.3:1)
            className="block size-4 rounded-full border-2 border-forest bg-paper shadow-sm transition-[transform,box-shadow] duration-(--duration-hover) outline-none hover:scale-110 focus-visible:shadow-[0_0_0_2px_var(--color-paper),0_0_0_4px_var(--color-forest)]"
          />
        ))}
      </Slider.Root>
      {/* Year ticks line up with the thumb centres: Radix keeps thumbs inside the track (8 px each side). */}
      <div className="relative mx-2 mt-1.5 h-4" aria-hidden>
        {years.map((y) => (
          <span
            key={y}
            className={cn(
              'num absolute top-0 -translate-x-1/2 text-caption transition-colors duration-(--duration-hover)',
              y >= period.from && y <= period.to ? 'font-semibold text-ink-2' : 'text-ink-3/60',
            )}
            style={{ left: `${((y - min) / span) * 100}%` }}
          >
            {y}
          </span>
        ))}
      </div>
    </div>
  );
}

export function CauseFilter({ idPrefix = 'filters' }: { idPrefix?: string }) {
  const causes = useUi((s) => s.causes);
  const toggleCause = useUi((s) => s.toggleCause);
  const labelId = `${idPrefix}-cause-label`;
  return (
    <div className="mt-5">
      <h3 id={labelId} className="text-body font-semibold text-ink">
        Presumed cause
      </h3>
      <div role="group" aria-labelledby={labelId} className="mt-1.5 -mx-2 flex flex-col">
        {CAUSE_GROUP_ORDER.map((g) => {
          const s = CAUSE_GROUPS[g];
          const c = GROUP_CLASS[g];
          const on = causes.includes(c);
          return (
            <button
              key={g}
              type="button"
              aria-pressed={on}
              title={g === 'construction' || g === 'other_human_clearing' ? 'Both clearing groups show or hide together' : undefined}
              onClick={() => toggleCause(c)}
              className="flex h-9 min-w-0 items-center gap-2.5 rounded-xl px-2 text-left transition-colors duration-(--duration-hover) outline-none hover:bg-sage focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span
                className={cn(
                  'grid size-[18px] shrink-0 place-items-center rounded-[6px] border transition-colors duration-(--duration-hover)',
                  on ? 'border-forest bg-forest text-ivory' : 'border-ink/25 bg-transparent',
                )}
                aria-hidden
              >
                {on ? <Check className="size-3" strokeWidth={3.25} /> : null}
              </span>
              <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: s.color, opacity: on ? 1 : 0.4 }} aria-hidden />
              <span className={cn('line text-body font-semibold', on ? 'text-ink' : 'text-ink-3')}>{s.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
