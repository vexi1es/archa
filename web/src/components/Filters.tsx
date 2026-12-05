// Filters (brief §3.1): loss years (range, default every year), presumed cause, area.
// They write to the one UI store, so the map, the Loss sites list, the summary and the export
// counter change together.
import { Slider } from 'radix-ui';
import { Check } from 'lucide-react';
import { useMeta } from '@/api/client';
import { AreaPicker } from '@/components/AreaPicker';
import { Button } from '@/components/ui/button';
import { CAUSES, CAUSE_ORDER } from '@/lib/colors';
import { formatPeriod } from '@/lib/format';
import { DEFAULT_LOSS_YEARS } from '@/lib/useSelection';
import { cn } from '@/lib/utils';
import { useUi } from '@/store/ui';

export function Filters() {
  const meta = useMeta();
  const years = meta.data?.years.loss ?? DEFAULT_LOSS_YEARS;
  const period = useUi((s) => s.period);
  const causes = useUi((s) => s.causes);
  const area = useUi((s) => s.area);
  const resetFilters = useUi((s) => s.resetFilters);
  const changed =
    period.from !== Math.min(...years) ||
    period.to !== Math.max(...years) ||
    causes.length !== CAUSE_ORDER.length ||
    area !== null;

  return (
    <section aria-labelledby="filters-title" className="border-t py-5">
      <div className="flex h-7 items-center justify-between gap-3">
        <h2 id="filters-title" className="text-[15px] font-bold text-ivory">
          Filters
        </h2>
        {changed ? (
          <Button variant="ghost" size="sm" onClick={() => resetFilters([...years])} className="text-satellite">
            Reset
          </Button>
        ) : null}
      </div>
      <PeriodFilter years={years} />
      <CauseFilter />
      <div className="mt-5">
        <h3 className="text-[13px] font-semibold text-mist">Area</h3>
        <div className="mt-2">
          <AreaPicker />
        </div>
      </div>
    </section>
  );
}

function PeriodFilter({ years }: { years: readonly number[] }) {
  const period = useUi((s) => s.period);
  const setPeriod = useUi((s) => s.setPeriod);
  const min = Math.min(...years);
  const max = Math.max(...years);
  const span = Math.max(1, max - min);

  return (
    <div className="mt-4">
      <div className="flex items-baseline justify-between gap-3">
        <h3 id="period-label" className="text-[13px] font-semibold text-mist">
          Loss years
        </h3>
        <span className="num text-[13px] font-medium text-ivory" aria-live="polite">
          {formatPeriod(period)}
        </span>
      </div>
      <Slider.Root
        aria-labelledby="period-label"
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
        <Slider.Track className="relative h-1.5 grow overflow-hidden rounded-full bg-ivory/12">
          <Slider.Range className="absolute h-full rounded-full bg-signal" />
        </Slider.Track>
        {(['From', 'To'] as const).map((label) => (
          <Slider.Thumb
            key={label}
            aria-label={`${label} year`}
            className="block size-4 rounded-full border-2 border-obsidian bg-ivory shadow-[0_0_0_1px_rgb(242_243_238/0.35)] transition-[transform,box-shadow] duration-(--duration-hover) outline-none hover:scale-110 focus-visible:shadow-[0_0_0_4px_rgb(200_243_106/0.45)]"
          />
        ))}
      </Slider.Root>
      {/* Year ticks line up with the thumb centres: Radix keeps thumbs inside the track (8 px each side). */}
      <div className="relative mx-2 mt-1.5 h-4" aria-hidden>
        {years.map((y) => (
          <span
            key={y}
            className={cn(
              'num absolute top-0 -translate-x-1/2 text-[10.5px] transition-colors duration-(--duration-panel)',
              y >= period.from && y <= period.to ? 'text-mist' : 'text-satellite/60',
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

function CauseFilter() {
  const causes = useUi((s) => s.causes);
  const toggleCause = useUi((s) => s.toggleCause);
  return (
    <div className="mt-5">
      <h3 id="cause-label" className="text-[13px] font-semibold text-mist">
        Presumed cause
      </h3>
      <div role="group" aria-labelledby="cause-label" className="mt-1.5 -mx-2 flex flex-col">
        {CAUSE_ORDER.map((c) => {
          const s = CAUSES[c];
          const on = causes.includes(c);
          return (
            <button
              key={c}
              type="button"
              aria-pressed={on}
              onClick={() => toggleCause(c)}
              className="flex h-9 min-w-0 items-center gap-2.5 rounded-lg px-2 text-left transition-colors duration-(--duration-hover) outline-none hover:bg-ivory/[0.05] focus-visible:ring-2 focus-visible:ring-ring/60"
            >
              <span
                className={cn(
                  'grid size-4 shrink-0 place-items-center rounded-[5px] border transition-colors duration-(--duration-hover)',
                  on ? 'border-signal bg-signal text-obsidian' : 'border-ivory/30 bg-transparent',
                )}
                aria-hidden
              >
                {on ? <Check className="size-3" strokeWidth={3.25} /> : null}
              </span>
              <s.icon className="size-4 shrink-0" style={{ color: s.color }} aria-hidden />
              <span className={cn('line text-[13.5px] font-semibold', on ? 'text-ivory' : 'text-satellite')}>
                {s.label}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
