// Summary of what is selected now (brief §3.1): forest 2018 and 2025, loss in ha and as a share of the
// 2018 forest, patch count, loss by year (bars) and by cause.
// Loss numbers come from useSelection(): the same patches as the map, the Loss sites list and the export.
// Forest totals come from /api/stats and cover both districts (the contract has no per-district forest).
import { motion } from 'motion/react';
import { useMeta, useStats } from '@/api/client';
import type { Cause } from '@/api/types';
import { OneLine } from '@/components/OneLine';
import { EmptyState, ErrorState, LoadingState } from '@/components/States';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { CAUSES, yearPalette } from '@/lib/colors';
import { formatArea, formatInt, formatPercent, formatPeriod } from '@/lib/format';
import { DUR, EASE_OUT } from '@/lib/motion';
import { emptyReason } from '@/lib/reasons';
import { areaLabel, type Period } from '@/lib/select';
import { DEFAULT_LOSS_YEARS, useSelection } from '@/lib/useSelection';
import { cn } from '@/lib/utils';
import { useUi } from '@/store/ui';

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

export function Summary() {
  const meta = useMeta();
  const stats = useStats();
  const sel = useSelection();
  const area = useUi((s) => s.area);
  const period = useUi((s) => s.period);
  const causes = useUi((s) => s.causes);
  const resetFilters = useUi((s) => s.resetFilters);
  const years = meta.data?.years.loss ?? DEFAULT_LOSS_YEARS;
  const title = areaLabel(area);
  const empty = !sel.isLoading && !sel.error && sel.summary.count === 0;
  const forest2018 = stats.data?.summary.forest_2018_ha;

  return (
    <section aria-label="Summary" className="pb-5">
      <div className="flex items-baseline gap-3">
        <OneLine as="h2" text={title} className="min-w-0 flex-1 text-[17px] font-bold text-ivory" />
        <span className="num shrink-0 text-[13px] text-mist">{formatPeriod(period)}</span>
      </div>

      {sel.error ? (
        <ErrorState error={sel.error} onRetry={sel.refetch} title="Loss figures didn't load" className="mt-2" />
      ) : sel.isLoading ? (
        <LoadingState label="Loading loss figures" rows={4} className="mt-3" />
      ) : (
        <>
          {empty ? (
            <EmptyState
              className="mt-2"
              title="No loss patches"
              reason={emptyReason({ areaMissing: sel.areaMissing, area, period, causes })}
              action={
                <Button variant="outline" size="sm" onClick={() => resetFilters([...years])}>
                  Reset filters
                </Button>
              }
            />
          ) : (
            <div className="mt-3">
              <p className="text-[13px] font-semibold text-satellite">Forest loss</p>
              <p className="num mt-0.5 text-[28px] leading-[1.15] font-semibold tracking-tight text-signal">
                {formatArea(sel.summary.areaHa)}
              </p>
              <p className="line mt-1 text-[13px] text-mist">
                <span className="num">{formatInt(sel.summary.count)}</span>{' '}
                {plural(sel.summary.count, 'patch', 'patches')}
                {!area && forest2018 ? (
                  <>
                    , <span className="num">{formatPercent(sel.summary.areaHa / forest2018, 2)}</span> of forest 2018
                  </>
                ) : null}
              </p>
            </div>
          )}
          <ForestTiles areaSet={!!area} />
          <YearBars data={sel.byYearAllPeriods} period={period} years={years} />
          {!empty ? <CauseRows rows={sel.summary.byCause} causes={causes} /> : null}
        </>
      )}
    </section>
  );
}

function ForestTiles({ areaSet }: { areaSet: boolean }) {
  const stats = useStats();
  if (stats.error) {
    return (
      <ErrorState
        error={stats.error}
        onRetry={() => void stats.refetch()}
        title="Forest totals didn't load"
        className="mt-3"
      />
    );
  }
  const s = stats.data?.summary;
  return (
    <div className="mt-4">
      <dl className="grid grid-cols-2 gap-2">
        <Tile label="Forest 2018" value={s?.forest_2018_ha} />
        <Tile label="Forest 2025" value={s?.forest_2025_ha} />
      </dl>
      {areaSet ? <p className="line mt-1.5 text-[12px] text-satellite">Forest totals cover both districts</p> : null}
    </div>
  );
}

function Tile({ label, value }: { label: string; value: number | undefined }) {
  return (
    <div className="min-w-0 rounded-lg border bg-panel px-2.5 py-2">
      <dt className="line text-[12px] font-semibold text-satellite">{label}</dt>
      <dd className="num line mt-0.5 text-[13px] font-medium text-ivory">
        {value === undefined ? <Skeleton className="my-0.5 h-4 w-24 bg-ivory/[0.06]" /> : formatArea(value)}
      </dd>
    </div>
  );
}

/** Loss per year for the area and causes, every year shown; years outside the period are dimmed.
 *  Click a bar to look at that year only (again to go back to every year); Shift-click extends the period. */
function YearBars({
  data,
  period,
  years,
}: {
  data: { year: number; ha: number; n: number }[];
  period: Period;
  years: readonly number[];
}) {
  const meta = useMeta();
  const setPeriod = useUi((s) => s.setPeriod);
  const colors = yearPalette(years, meta.data);
  const max = Math.max(0, ...data.map((d) => d.ha));
  const full: Period = { from: Math.min(...years), to: Math.max(...years) };

  const pick = (y: number, extend: boolean) => {
    if (extend) setPeriod({ from: Math.min(period.from, y), to: Math.max(period.to, y) });
    else if (period.from === y && period.to === y) setPeriod(full);
    else setPeriod({ from: y, to: y });
  };

  return (
    <div className="mt-5">
      <h3 className="text-[13px] font-semibold text-mist">Loss by year</h3>
      <div className="mt-2.5 flex h-[76px] items-end gap-1 border-b border-ivory/15">
        {data.map((d) => {
          const inPeriod = d.year >= period.from && d.year <= period.to;
          const h = max > 0 && d.ha > 0 ? Math.max((d.ha / max) * 100, 3) : 0;
          return (
            <Tooltip key={d.year}>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={(e) => pick(d.year, e.shiftKey)}
                  aria-pressed={inPeriod}
                  aria-label={`${d.year}: ${formatArea(d.ha)}, ${d.n} ${plural(d.n, 'patch', 'patches')}`}
                  className="flex h-full flex-1 items-end justify-center rounded-t-md transition-colors duration-(--duration-hover) outline-none hover:bg-ivory/[0.05] focus-visible:ring-2 focus-visible:ring-ring/60"
                >
                  <motion.span
                    className="block w-full max-w-[26px] rounded-t-[4px]"
                    style={{ backgroundColor: colors[d.year] }}
                    initial={false}
                    animate={{ height: `${h}%`, opacity: inPeriod ? 1 : 0.28 }}
                    transition={{ duration: DUR.panel, ease: EASE_OUT }}
                  />
                </button>
              </TooltipTrigger>
              <TooltipContent side="top">
                <span className="num">{d.year}</span>: <span className="num">{formatArea(d.ha)}</span>,{' '}
                <span className="num">{formatInt(d.n)}</span> {plural(d.n, 'patch', 'patches')}
              </TooltipContent>
            </Tooltip>
          );
        })}
      </div>
      <div className="mt-1 flex gap-1" aria-hidden>
        {data.map((d) => (
          <span
            key={d.year}
            className={cn(
              'num flex-1 text-center text-[10.5px] transition-colors duration-(--duration-panel)',
              d.year >= period.from && d.year <= period.to ? 'text-mist' : 'text-satellite/60',
            )}
          >
            {d.year}
          </span>
        ))}
      </div>
    </div>
  );
}

function CauseRows({ rows, causes }: { rows: { cause: Cause; ha: number; n: number }[]; causes: readonly Cause[] }) {
  return (
    <div className="mt-5">
      <h3 className="text-[13px] font-semibold text-mist">By presumed cause</h3>
      <ul className="mt-2 flex flex-col gap-2">
        {rows.map((r) => {
          const s = CAUSES[r.cause];
          const on = causes.includes(r.cause);
          return (
            <li key={r.cause} className={cn('min-w-0', !on && 'opacity-45')}>
              <div className="flex min-w-0 items-center gap-2">
                <s.icon className="size-4 shrink-0" style={{ color: s.color }} aria-hidden />
                <OneLine text={s.label} className="min-w-0 flex-1 text-[13px] font-semibold text-ivory" />
                <span className="num shrink-0 text-[13px] text-ivory">{on ? formatArea(r.ha) : '—'}</span>
              </div>
              <p className="line pl-6 text-[12px] text-satellite">
                {on ? (
                  <>
                    <span className="num">{formatInt(r.n)}</span> {plural(r.n, 'patch', 'patches')}
                  </>
                ) : (
                  'Hidden by the cause filter'
                )}
              </p>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
