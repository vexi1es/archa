// Map screen header (deck slide 06 + the reference's breadcrumb/title row):
//   Bostanlyk + Zaamin                                [Reset filters] [Area ▾] [Tour] [Export]
//   (when nothing is found, Reset filters moves next to the reason instead)
//   93.21 ha of candidate tree-cover loss, 226 sites to check                   (H1, one line from 1280 px)
//   Between summer 2018 and summer 2025. Causes are presumed; each site needs a field check. ⓘ   (one sentence)
// The ⓘ opens a popover on hover and on click (a Radix tooltip closes on pointerdown, so a click used to show
// nothing): what "bare for two summers" means, the share of the area with clear pictures, ≈ football fields.
// Loss figures come from useSelection(): the same sites as the map, the list, the funnel's last row and the export.
import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { Download, Info, Play, RotateCcw } from 'lucide-react';
import { useTour } from '@/tour/tourStore';
import { useMeta, useStats } from '@/api/client';
import { CountUp } from '@/components/CountUp';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Skeleton } from '@/components/ui/skeleton';
import { CAUSE_ORDER } from '@/lib/colors';
import { FOOTBALL_FIELD_HA, forestFor, isCustomArea } from '@/lib/forest';
import { formatHa, formatInt, formatPercent } from '@/lib/format';
import { emptyReason } from '@/lib/reasons';
import { useRoute } from '@/lib/route';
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

  const fields = formatInt(sel.summary.areaHa / FOOTBALL_FIELD_HA);

  return (
    // Three rows: breadcrumb | actions, headline, subline. On a short (laptop) window two: the subline takes the
    // breadcrumb's place beside the actions (the area menu already names the area), and the map gets the 28 px.
    <header className="grid min-w-0 shrink-0 grid-cols-[minmax(0,1fr)_auto] gap-x-2 [grid-template-areas:'crumb_actions'_'h1_h1'_'sub_sub'] short:[grid-template-areas:'sub_actions'_'h1_h1']">
      {/* breadcrumb: text-small, ink-3 */}
      <p className="line min-w-0 self-center text-[13px] leading-[18px] font-medium text-ink-3 [grid-area:crumb] short:hidden" title={where}>
        {where}
      </p>
      <div className="flex h-9 min-w-0 items-center justify-end gap-2 [grid-area:actions] max-sm:h-11">
        {changed && !empty ? (
          <Button
            variant="ghost"
            onClick={() => resetFilters([...years])}
            className="h-9 gap-2 rounded-full px-3 text-[14px] font-semibold text-ink-2 hover:bg-sage hover:text-ink max-sm:size-11 max-sm:px-0 max-[420px]:hidden [&_svg]:size-4"
            aria-label="Reset filters"
          >
            <RotateCcw aria-hidden />
            <span className="max-sm:sr-only">Reset filters</span>
          </Button>
        ) : null}
        <AreaMenu />
        {/* secondary */}
        <Button
          data-tour="tour"
          variant="outline"
          onClick={() => useTour.getState().start()}
          className="h-9 gap-2 rounded-full border-ink/20 bg-paper px-4 text-[14px] font-semibold text-ink hover:bg-sage max-sm:h-11 [&_svg]:size-4"
          title="Play the guided tour (Space pauses, arrows step, Esc exits)"
        >
          <Play aria-hidden />
          Tour
        </Button>
        {/* primary: the one lime button of the screen */}
        <Button
          data-tour="export"
          onClick={() => setExportOpen(true)}
          // the export dialog returns focus here when it closes
          data-export-trigger
          className="h-9 gap-2 rounded-full bg-signal px-4 text-[14px] font-semibold text-ink hover:bg-signal hover:brightness-[0.95] max-sm:h-11 [&_svg]:size-4"
        >
          <Download aria-hidden />
          Export
        </Button>
      </div>

      {/* text-display: 30 px at 1280, 38 px at 1920; one line from 1280 px, may wrap (balanced) below.
          One h1 per page: the map stays mounted under the other pages, so its headline is only an h1 on the map. */}
      <Headline
        data-tour="headline"
        className="mt-1 text-[clamp(30px,calc(1.25vw+14px),38px)] leading-[1.2] font-extrabold tracking-[-0.025em] text-balance text-ink [grid-area:h1] max-sm:text-[24px] min-[1280px]:truncate short:mt-0.5"
      >
        {sel.error ? (
          'Forest loss'
        ) : sel.isLoading ? (
          // a span, not <Skeleton> (a div): off the map route the headline is a <p>, and a div inside it is invalid (qa-build)
          <span aria-hidden data-slot="skeleton" className="animate-skeleton my-1 block h-7 w-[min(560px,80%)] rounded-lg bg-ink/[0.07] 2xl:h-9" />
        ) : empty ? (
          'No loss sites match these filters'
        ) : (
          <>
            {/* two decimals (DECISIONS §1), not the team's one-decimal "93.2" */}
            <span data-tour="headline-ha" className="text-forest tabular-nums" title={`≈ ${fields} football fields`}>
              <CountUp value={sel.summary.areaHa} format={formatHa} /> ha
            </span>{' '}
            of candidate tree-cover loss,{' '}
            <span data-tour="headline-sites" className="tabular-nums">
              <CountUp value={sel.summary.count} format={formatInt} />
            </span>{' '}
            {plural(sel.summary.count, 'site', 'sites')} to check
          </>
        )}
      </Headline>

      {/* subline: text-body, ink-2, one sentence on one line (wraps on a phone); the rest is in the ⓘ */}
      <div className="mt-1 flex h-6 min-w-0 items-center gap-1 text-[14px] leading-5 font-medium text-ink-2 [grid-area:sub] max-sm:h-auto max-sm:text-[13px] max-sm:[&_.line]:whitespace-normal short:mt-0 short:self-center">
        {sel.error ? (
          <span className="line text-ink-3">Loss figures didn't load.</span>
        ) : sel.isLoading ? (
          <Skeleton className="h-3.5 w-80 rounded-md bg-ink/[0.06]" />
        ) : empty ? (
          <span className="line text-ink-3">{emptyReason({ areaMissing: sel.areaMissing, area, period, causes })}</span>
        ) : (
          <p className="line min-w-0">
            Between summer <span className="num">{period.from - 1}</span> and summer <span className="num">{period.to}</span>. Causes
            are presumed. Field check needed.
          </p>
        )}
        {!sel.error && !sel.isLoading ? <HowCounted share={share} where={where} both={!area} fields={empty ? null : fields} /> : null}
        {sel.error ? (
          <Button variant="outline" size="sm" onClick={sel.refetch} className="ml-1 h-8 rounded-full px-3 text-[13px] font-semibold">
            Retry
          </Button>
        ) : null}
        {empty ? (
          <Button
            variant="outline"
            size="sm"
            onClick={() => resetFilters([...years])}
            className="ml-1 h-8 rounded-full px-3 text-[13px] font-semibold"
          >
            Reset filters
          </Button>
        ) : null}
      </div>
    </header>
  );
}

const HOVER_OPEN_MS = 300;
const HOVER_CLOSE_MS = 160;

/**
 * ⓘ after the subline: how the headline is counted. Hover opens it (and moving onto it keeps it open); a click or a
 * tap pins it open until a second click, Esc or a click outside. Focus is never moved, so hovering steals nothing.
 */
function HowCounted({ share, where, both, fields }: { share: number | null; where: string; both: boolean; fields: string | null }) {
  const [open, setOpen] = useState(false);
  const pinned = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const later = (fn: () => void, ms: number) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(fn, ms);
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const hoverIn = (e: { pointerType: string }) => {
    if (e.pointerType === 'mouse') later(() => setOpen(true), open ? 0 : HOVER_OPEN_MS);
  };
  const hoverOut = (e: { pointerType: string }) => {
    if (e.pointerType === 'mouse' && !pinned.current) later(() => setOpen(false), HOVER_CLOSE_MS);
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        // Esc and outside clicks arrive here
        if (!next) pinned.current = false;
        window.clearTimeout(timer.current);
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="How the loss is counted"
          onPointerEnter={hoverIn}
          onPointerLeave={hoverOut}
          onClick={(e) => {
            // our own toggle: a click after a hover-open pins it instead of closing it
            e.preventDefault();
            window.clearTimeout(timer.current);
            if (open && pinned.current) {
              pinned.current = false;
              setOpen(false);
            } else {
              pinned.current = true;
              setOpen(true);
            }
          }}
          className="-my-0.5 grid size-7 shrink-0 place-items-center rounded-full text-ink-3 outline-none transition-colors duration-(--duration-hover) hover:bg-sage hover:text-ink focus-visible:ring-2 focus-visible:ring-ring aria-expanded:bg-sage aria-expanded:text-ink"
        >
          <Info className="size-4" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="bottom"
        align="start"
        sideOffset={8}
        onPointerEnter={hoverIn}
        onPointerLeave={hoverOut}
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
        className="w-[320px] gap-2 rounded-xl border-0 bg-paper p-4 text-[13px] leading-[18px] font-medium text-ink-2 shadow-[0_8px_24px_rgb(11_13_12/0.12)] ring-1 ring-ink/10"
      >
        <p>
          A site counts when the ground stayed <span className="font-semibold text-ink">bare for two summers</span>: forest in
          2018, not forest in 2024 or 2025. Causes are presumed from satellite evidence.
        </p>
        <p>
          {share !== null ? (
            <>
              <span className="num font-semibold text-ink">{formatPercent(share, 0)}</span> of {where} had clear pictures
              {both ? ' (average of the two districts)' : ''}.{' '}
            </>
          ) : null}
          Loss is counted only where both summers had at least three cloud-free satellite pictures.
        </p>
        {fields !== null ? (
          <p>
            That is about <span className="num font-semibold text-ink">{fields}</span> football fields.
          </p>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
