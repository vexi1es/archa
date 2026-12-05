import type { ComponentProps } from 'react';
import { useRoute } from '@/lib/route';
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
import { forestFor, isCustomArea } from '@/lib/forest';
import { formatInt, formatPercent } from '@/lib/format';
import { emptyReason } from '@/lib/reasons';
import { areaLabel, featureNames } from '@/lib/select';
import { DEFAULT_LOSS_YEARS, useSelection } from '@/lib/useSelection';
import { useUi } from '@/store/ui';
import { AreaMenu } from './AreaMenu';

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

function Headline(props: ComponentProps<'h1'>) {
  const route = useRoute();
  // the passport (#/site/<id>/passport) is drawn over the map and has its own h1
  return route === 'map' && !window.location.hash.startsWith('#/site/') ? <h1 {...props} /> : <p {...props} />;
}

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
      <div className="flex h-9 min-w-0 items-center gap-2 max-sm:h-11">
        <p className="line min-w-0 flex-1 text-[13.5px] font-semibold text-ink-2" title={where}>
          {where}
        </p>
        {changed && !empty ? (
          <Button
            variant="ghost"
            onClick={() => resetFilters([...years])}
            className="h-9 rounded-full px-3 text-[13.5px] font-semibold text-ink-2 hover:text-ink max-sm:size-11 max-sm:px-0 max-[420px]:hidden"
            aria-label="Reset filters"
          >
            <RotateCcw aria-hidden />
            <span className="max-sm:sr-only">Reset filters</span>
          </Button>
        ) : null}
        <AreaMenu />
        <Button
          data-tour="tour"
          variant="outline"
          onClick={() => useTour.getState().start()}
          className="h-9 rounded-full border-ink/15 bg-paper px-3.5 text-[13.5px] font-semibold text-ink hover:bg-sage max-sm:h-11"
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
          className="h-9 rounded-full bg-signal px-4 max-sm:h-11 text-[13.5px] font-bold text-ink shadow-[inset_0_0_0_1px_rgb(11_13_12/0.12)] hover:bg-[#bde65c]"
        >
          <Download aria-hidden />
          Export
        </Button>
      </div>

      {/* one h1 per page: the map stays mounted under the other pages, so its headline is only an h1 on the map */}
      <Headline data-tour="headline" className="mt-1 line text-[30px] leading-[38px] max-sm:text-[24px] max-sm:leading-[30px] max-sm:whitespace-normal! font-extrabold tracking-[-0.025em] text-ink 2xl:text-[38px] 2xl:leading-[46px]">
        {sel.error ? (
          'Forest loss'
        ) : sel.isLoading ? (
          <Skeleton className="my-1.5 h-7 w-[min(560px,80%)] rounded-lg bg-ink/[0.07] 2xl:h-9" />
        ) : empty ? (
          'No loss sites match these filters'
        ) : (
          <>
            <span data-tour="headline-ha" className="text-forest tabular-nums">
              <CountUp value={sel.summary.areaHa} format={haOne} /> ha
            </span>{' '}
            of candidate tree-cover loss,{' '}
            <span data-tour="headline-sites" className="tabular-nums">
              <CountUp value={sel.summary.count} format={formatInt} />
            </span>{' '}
            {plural(sel.summary.count, 'site', 'sites')} to check
          </>
        )}
      </Headline>

      <div className="mt-0.5 flex h-6 min-w-0 items-center gap-2 text-[15px] text-ink-2 max-sm:h-auto max-sm:text-[13.5px] max-sm:[&_.line]:whitespace-normal">
        {sel.error ? (
          <span className="line text-ink-3">Loss figures didn't load.</span>
        ) : sel.isLoading ? (
          <Skeleton className="h-3.5 w-80 rounded-md bg-ink/[0.06]" />
        ) : empty ? (
          <span className="line text-ink-3">{emptyReason({ areaMissing: sel.areaMissing, area, period, causes })}</span>
        ) : (
          <>
            {/* one sentence; the rest is in the ⓘ */}
            <span className="line min-w-0">
              Summers <span className="font-semibold text-ink tabular-nums">{period.from - 1}</span> →{' '}
              <span className="font-semibold text-ink tabular-nums">{period.to}</span>.{' '}
              <span className="font-semibold text-ink">Each site needs a field check.</span>
            </span>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label="How the loss is counted"
                  className="grid size-6 shrink-0 place-items-center rounded-full text-ink-3 outline-none hover:text-ink-2 focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Info className="size-3.5" aria-hidden />
                </button>
              </TooltipTrigger>
              <TooltipContent side="bottom" className="max-w-[320px]">
                A site counts when the ground stayed bare for two summers. Causes are presumed from satellite evidence.
                Loss is counted only where both summers had at least three clear views to compare
                {share !== null ? `: ${formatPercent(share, 1)} of ${where}` : ''}
                {share !== null && !area ? ' (simple mean of the two districts)' : ''}.
              </TooltipContent>
            </Tooltip>
          </>
        )}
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

/** People read "93.2 ha"; two decimals stay in tables and exports. */
const haOne = (x: number) => x.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

