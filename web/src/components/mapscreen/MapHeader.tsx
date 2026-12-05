// Map screen header (deck slide 06 + the reference's breadcrumb/title row):
//   MAP / BOSTANLYK + ZAAMIN                               [Reset filters] [Area ▾] [Export]
//   (when nothing is found, Reset filters moves next to the reason instead)
//   128.40 ha of forest lost between 2018 and 2025
//   214 patches · 1.04% of the 2018 forest · within the analysed territory (93%)
// Loss figures come from useSelection(): the same patches as the map, the Loss sites list and the export.
import { Download, Info, Play, RotateCcw } from 'lucide-react';
import { useTour } from '@/tour/tourStore';
import { useMeta, useStats } from '@/api/client';
import { CountUp } from '@/components/CountUp';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { CAUSE_ORDER } from '@/lib/colors';
import { FOOTBALL_FIELD_HA, forestFor, isCustomArea } from '@/lib/forest';
import { formatHa, formatInt, formatPercent } from '@/lib/format';
import { emptyReason } from '@/lib/reasons';
import { areaLabel, featureNames } from '@/lib/select';
import { DEFAULT_LOSS_YEARS, useSelection } from '@/lib/useSelection';
import { useUi } from '@/store/ui';
import { AreaMenu } from './AreaMenu';

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

export function MapHeader() {
  const meta = useMeta();
  const stats = useStats();
  const sel = useSelection();
  const area = useUi((s) => s.area);
  const period = useUi((s) => s.period);
  const causes = useUi((s) => s.causes);
  const resetFilters = useUi((s) => s.resetFilters);
  const setExportOpen = useUi((s) => s.setExportOpen);
  const years = meta.data?.years.loss ?? DEFAULT_LOSS_YEARS;

  const custom = isCustomArea(area);
  const forest = forestFor(area, stats.data);
  const share = custom || stats.error ? null : (forest?.analysed ?? null);
  const changed =
    period.from !== Math.min(...years) ||
    period.to !== Math.max(...years) ||
    causes.length !== CAUSE_ORDER.length ||
    area !== null;
  const empty = !sel.isLoading && !sel.error && sel.summary.count === 0;
  const districts = featureNames(meta.data?.districts);
  const where = area ? areaLabel(area) : districts.length ? districts.join(' + ') : areaLabel(null);

  return (
    <header className="flex min-w-0 shrink-0 flex-col">
      <div className="flex h-9 min-w-0 items-center gap-2">
        <p className="line min-w-0 flex-1 text-[14px] font-semibold text-ink-2" title={where}>
          {where}
        </p>
        {changed && !empty ? (
          <Button
            variant="ghost"
            onClick={() => resetFilters([...years])}
            className="h-9 rounded-full px-3 text-[13px] font-semibold text-ink-2 hover:text-ink"
          >
            <RotateCcw aria-hidden />
            Reset filters
          </Button>
        ) : null}
        <AreaMenu />
        <Button
          data-tour="tour"
          variant="outline"
          onClick={() => useTour.getState().start()}
          className="h-9 rounded-full border-ink/15 bg-paper px-3.5 text-[13.5px] font-semibold text-ink hover:bg-sage"
          title="Play the guided tour (Space pauses, arrows step, Esc exits)"
        >
          <Play aria-hidden className="fill-current" />
          Tour
        </Button>
        <Button
          data-tour="export"
          onClick={() => setExportOpen(true)}
          // the export dialog returns focus here when it closes
          data-export-trigger
          className="h-9 rounded-full bg-signal px-4 text-[13.5px] font-bold text-ink shadow-[inset_0_0_0_1px_rgb(11_13_12/0.12)] hover:bg-[#bde65c]"
        >
          <Download aria-hidden />
          Export
        </Button>
      </div>

      <h1 data-tour="headline" className="mt-1 line text-[30px] leading-[38px] max-sm:text-[24px] max-sm:leading-[30px] max-sm:whitespace-normal! font-extrabold tracking-[-0.025em] text-ink 2xl:text-[38px] 2xl:leading-[46px]">
        {sel.error ? (
          'Forest loss'
        ) : sel.isLoading ? (
          <Skeleton className="my-1.5 h-7 w-[min(560px,80%)] rounded-lg bg-ink/[0.07] 2xl:h-9" />
        ) : empty ? (
          'No loss sites match these filters'
        ) : (
          <>
            <span data-tour="headline-ha" className="text-forest tabular-nums">
              <CountUp value={sel.summary.areaHa} format={formatHa} /> ha
            </span>{' '}
            of probable tree-cover loss,{' '}
            <span data-tour="headline-sites" className="tabular-nums">
              <CountUp value={sel.summary.count} format={formatInt} />
            </span>{' '}
            {plural(sel.summary.count, 'site', 'sites')} to check
          </>
        )}
      </h1>

      <div className="mt-0.5 flex h-6 min-w-0 items-center gap-2 text-[14px] text-ink-2">
        {sel.error ? (
          <span className="line text-ink-3">Loss figures didn't load.</span>
        ) : sel.isLoading ? (
          <Skeleton className="h-3.5 w-80 rounded-md bg-ink/[0.06]" />
        ) : empty ? (
          <span className="line text-ink-3">{emptyReason({ areaMissing: sel.areaMissing, area, period, causes })}</span>
        ) : (
          <>
            <span className="shrink-0">
              Summers <span className="num font-semibold text-ink">{period.from - 1}</span> to{' '}
              <span className="num font-semibold text-ink">{period.to}</span>
            </span>
            <span className="contents max-sm:hidden">
              <Dot />
            </span>
            <span className="line min-w-0 shrink max-sm:hidden">
              bare for two summers, causes presumed, <span className="font-semibold text-ink">each site needs a field check</span>
            </span>
            <span className="hidden shrink-0 items-center gap-2 2xl:flex">
              <Dot />≈ <span className="num font-semibold text-ink">{formatInt(sel.summary.areaHa / FOOTBALL_FIELD_HA)}</span>{' '}
              football fields
            </span>
          </>
        )}
        {!sel.error && !sel.isLoading ? (
          <span className="contents max-sm:hidden">
            <Dot />
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  className="flex shrink-0 items-center gap-1.5 rounded-md text-ink-3 outline-none hover:text-ink-2 focus-visible:ring-2 focus-visible:ring-ring"
                >
                  where the picture is clear
                  <Info className="size-3.5" aria-hidden />
                </button>
              </TooltipTrigger>
              <TooltipContent side="bottom" className="max-w-[300px]">
                Loss is counted only where both summers had at least three clear views to compare
                {share !== null ? `: ${formatPercent(share, 1)} of ${where}` : ''}
                {share !== null && !area ? ' (simple mean of the two districts)' : ''}.
              </TooltipContent>
            </Tooltip>
          </span>
        ) : null}
        {sel.error ? (
          <Button variant="outline" size="sm" onClick={sel.refetch} className="ml-1 rounded-full">
            Retry
          </Button>
        ) : null}
        {empty ? (
          <Button variant="outline" size="sm" onClick={() => resetFilters([...years])} className="ml-1 rounded-full">
            Reset filters
          </Button>
        ) : null}
      </div>
    </header>
  );
}

function Dot() {
  return (
    <span className="shrink-0 text-ink-3/50" aria-hidden>
      ·
    </span>
  );
}
