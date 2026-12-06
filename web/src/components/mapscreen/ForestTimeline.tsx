// Under the map: the funnel from alarms to the map for the area, and loss by year. The year bars ARE the period filter:
// click a year to look at it alone (again for every year), drag across bars for a range, Shift-click to extend.
// Each bar is a button, so the keyboard does the same (Enter, Shift+Enter). The same period goes to the list,
// the headline and the export.
// Data check (SPEC F): the funnel's last row is the headline's own number (useSelection: the sites that pass the area,
// period and cause filters), so the two always agree. It used to be /api/stats `loss_v3_raster_ha` (a pixel count for
// all years and causes, rounded to 0.1 ha): 88.30 ha next to a headline of 88.10 ha for Bostanlyk 2019–2024.
// When the period or the causes are narrowed, the row's label says so; the pixel count stays in its tooltip.
import { useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useMeta, useStats } from '@/api/client';
import { CountUp } from '@/components/CountUp';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { forestFor, isCustomArea } from '@/lib/forest';
import { formatArea, formatHa, formatInt, formatPeriod, formatSummers } from '@/lib/format';
import { DUR, EASE_IN_OUT, EASE_OUT, stagger } from '@/lib/motion';
import { areaLabel, type Period } from '@/lib/select';
import { DEFAULT_LOSS_YEARS, useSelection } from '@/lib/useSelection';
import { cn } from '@/lib/utils';
import { useUi } from '@/store/ui';
import { CAUSE_ORDER, CAUSES, yearPalette } from '@/lib/colors';
import { useEffect } from 'react';
import { Pause, Play, RotateCcw, TriangleAlert } from 'lucide-react';
import { useView } from '@/map/viewStore';

const PLAY_STEP_MS = 1100;

/** Plays the years: the period grows one summer at a time, the map, list and counters follow. */
function PlayYears({ years }: { years: number[] }) {
  const playing = useView((s) => s.playing);
  const setPlaying = useView((s) => s.setPlaying);
  useEffect(() => {
    if (!playing || !years.length) return;
    const from = years[0];
    let k = 0;
    useUi.getState().setPeriod({ from, to: from });
    const t = window.setInterval(() => {
      k += 1;
      if (k >= years.length) {
        window.clearInterval(t);
        setPlaying(false);
        return;
      }
      useUi.getState().setPeriod({ from, to: years[k] });
    }, PLAY_STEP_MS);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- years are fixed for a run
  }, [playing]);
  return (
    <button
      type="button"
      data-tour="play-years"
      onClick={() => setPlaying(!playing)}
      aria-label={playing ? 'Stop playing the years' : 'Play the years one by one'}
      title={playing ? 'Stop' : 'Play the years one by one'}
      // 28 px secondary circle (not lime: the header Export is the screen's one primary)
      className={cn(
        'grid size-7 shrink-0 place-items-center rounded-full border outline-none transition-colors duration-(--duration-hover) focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-3.5',
        playing ? 'border-ink bg-ink text-ivory' : 'border-ink/20 bg-paper text-ink hover:bg-sage',
      )}
    >
      {playing ? <Pause className="fill-current" aria-hidden /> : <Play className="ml-px fill-current" aria-hidden />}
    </button>
  );
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
/** Value label above a bar, ha with 2 decimals like every area (below 0.1 ha in m²): "32.86", "0.48", "400 m²". */
const short = (ha: number) => (ha === 0 ? '0' : ha < 0.1 ? formatArea(ha) : formatHa(ha));
/** Tallest bar in px; the 56 px track leaves room for the value label above it. */
const BAR_MAX = 36;
/** "93.21 ha" while counting up (formatArea would switch to m² on the way). */
const haText = (ha: number) => `${formatHa(ha)} ha`;

export function ForestTimeline() {
  return (
    <section
      aria-label="Forest and loss by year"
      // below 1280 px the funnel stacks above the bars (side by side the bars got ~10 px slots at 1024)
      className="flex min-h-0 shrink-0 items-stretch gap-5 rounded-3xl border bg-paper px-5 py-3 max-[1279px]:flex-col max-[1279px]:gap-3 2xl:gap-6 2xl:px-6 2xl:py-4"
    >
      <ForestStat />
      <div className="w-px shrink-0 self-stretch bg-ink/10 max-[1279px]:hidden" aria-hidden />
      <LossByYear />
    </section>
  );
}

/** The task-minimum mask is "summer NDVI ≥ 0.45": it includes meadows and fields, so it is not a forest area. */
const MASK_NOTE = (f2018: number | null, f2025: number | null) =>
  `Green cover (summer NDVI ≥ 0.45, the task's minimum; includes meadows and fields): ${f2018 === null ? '—' : formatInt(f2018)} ha in 2018, ` +
  `${f2025 === null ? '—' : formatInt(f2025)} ha in 2025. Not the forest area.`;

/**
 * From alarms to the map: plain NDVI differencing with the task's thresholds, then woody land seen in one summer (v2),
 * then the product: forest lost and bare for two summers (v3), the map. The first two rows are whole-run figures from
 * /api/stats (2018 against 2025, they cannot be split by year); the last row is the headline's number, from the same
 * sites, so it follows the period and the causes and its label says when it does.
 */
function ForestStat() {
  const stats = useStats();
  const meta = useMeta();
  const sel = useSelection();
  const area = useUi((s) => s.area);
  const period = useUi((s) => s.period);
  const causes = useUi((s) => s.causes);
  const years = meta.data?.years.loss ?? DEFAULT_LOSS_YEARS;
  const forest = forestFor(area, stats.data);
  const custom = isCustomArea(area);
  const f = forest?.funnel;

  const periodNarrowed = period.from !== Math.min(...years) || period.to !== Math.max(...years);
  const causesNarrowed = causes.length !== CAUSE_ORDER.length;
  // name what is hidden, in the cause panel's words: "2 of 3 causes" read wrong next to its four rows
  const hidden = CAUSE_ORDER.filter((c) => !causes.includes(c)).map((c) => CAUSES[c].label.toLowerCase());
  const hiddenText = hidden.length > 1 ? `${hidden.slice(0, -1).join(', ')} and ${hidden[hidden.length - 1]}` : hidden.join('');
  // DECISIONS §6: the label stays "Bare for two summers"; what the number follows is said in its tooltip
  const lastTip =
    'Forest in 2018, not forest in 2024 or 2025. This is the map: the same sites and number as the headline' +
    (periodNarrowed ? `, first lost in ${formatPeriod(period)}` : '') +
    (causesNarrowed ? `, without ${hiddenText}` : '') +
    '. The rows above cover every year and cause.' +
    // districts and protected areas also have the raster's own count (0.1 ha steps): only here, labelled
    (area && f?.v3 != null ? ` Raster, all loss years: ${formatHa(f.v3)} ha.` : '');

  const rows = f
    ? [
        {
          key: 'funnel-baseline',
          label: 'Greenness drop only',
          ha: f.baseline,
          tip: "The task's baseline: summer greenness (NDVI) ≥ 0.45 in 2018 and a drop of ≥ 0.15 by 2025. Mostly meadows and fields.",
        },
        {
          key: 'funnel-v2',
          label: 'One summer, woody land',
          ha: f.v2,
          // never "mostly false alarms": no person measured that (amendment 19). The split is the team's measured
          // figure for both districts (docs/runs.md 18:45), so a single area names whose figure it is.
          tip: area
            ? 'Candidates on woody land (v2), set aside: for both districts, 1,678 of 2,299 ha drop only in summer 2025.'
            : 'Candidates on woody land (v2), set aside: 1,678 of 2,299 ha drop only in summer 2025.',
        },
      ]
    : [];

  return (
    <div
      data-tour="funnel"
      // 308 px: the title "From greenness drop to the map" (≈ 306 px at 20 px) stays on one line.
      // A drawn area has no run totals: the block shrinks to one short note and the year bars take the room (team).
      className={cn('flex shrink-0 flex-col', custom ? 'min-[1280px]:w-[200px]' : 'min-[1280px]:w-[308px]')}
      title={forest ? MASK_NOTE(forest.f2018, forest.f2025) : undefined}
    >
      {/* one line in the 308 px block; in the 200 px block of a drawn area it wraps instead of running under the bars */}
      <h2
        className={cn(
          'text-[20px] leading-7 font-bold tracking-[-0.01em] text-balance text-ink',
          !custom && 'min-[1280px]:whitespace-nowrap',
        )}
      >
        From greenness drop to the map
      </h2>
      {stats.error && !custom ? (
        <p className="mt-2 text-[13px] leading-[18px] text-ink-3">
          Loss totals didn't load.{' '}
          <button type="button" onClick={() => void stats.refetch()} className="font-semibold text-forest underline-offset-2 hover:underline">
            Retry
          </button>
        </p>
      ) : custom ? (
        <p className="mt-2 text-[13px] leading-[18px] text-ink-3" title="Run totals exist for districts and protected areas">
          Run totals only, not for {area?.type === 'polygon' ? 'a drawn area' : `the ${areaLabel(area).toLowerCase()}`}
        </p>
      ) : forest === undefined || sel.isLoading ? (
        <div className="mt-2 flex flex-col gap-1.5">
          <Skeleton className="h-4 w-40 rounded-md bg-ink/[0.07]" />
          <Skeleton className="h-4 w-36 rounded-md bg-ink/[0.07]" />
          <Skeleton className="h-4 w-32 rounded-md bg-ink/[0.07]" />
        </div>
      ) : forest === null && sel.error ? (
        <p className="mt-2 line text-[13px] leading-[18px] text-ink-3">Not computed for this area yet</p>
      ) : (
        <dl className="mt-2 grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-0.5">
          {rows.map((r) => (
            <div key={r.key} className="contents" title={r.tip}>
              <dt className="line text-[13px] leading-[18px] text-ink-3">{r.label}</dt>
              <dd data-tour={r.key} className="num line text-right text-[13px] leading-[18px] text-ink-2">
                {r.ha === null ? '—' : `${formatInt(r.ha)} ha`}
              </dd>
            </div>
          ))}
          <div className="contents" title={lastTip}>
            <dt className="line text-[13px] leading-5 font-semibold text-ink">Bare for two summers</dt>
            <dd data-tour="funnel-v3" className="num line text-right text-[14px] leading-5 font-semibold text-ink">
              {sel.error ? '—' : <CountUp value={sel.summary.areaHa} format={haText} />}
            </dd>
          </div>
        </dl>
      )}
    </div>
  );
}

function LossByYear() {
  const meta = useMeta();
  const sel = useSelection();
  const period = useUi((s) => s.period);
  const setPeriod = useUi((s) => s.setPeriod);
  const years = meta.data?.years.loss ?? DEFAULT_LOSS_YEARS;
  const data = sel.byYearAllPeriods;
  const n = data.length;
  const full: Period = { from: Math.min(...years), to: Math.max(...years) };
  const narrowed = period.from !== full.from || period.to !== full.to;
  const top = Math.max(0, ...data.map((d) => d.ha));
  // the resting value label sits over the tallest bar of the period (never over a greyed-out year)
  const topIn = Math.max(0, ...data.filter((d) => d.year >= period.from && d.year <= period.to).map((d) => d.ha));
  const peak = data.findIndex((d) => d.ha === topIn && topIn > 0 && d.year >= period.from && d.year <= period.to);
  // the same year colours as the sites on the map and the legend (tokens --year-YYYY)
  const yearColors = yearPalette(years, meta.data);

  const [hover, setHover] = useState<number | null>(null);
  // Bars grow by height, which MotionConfig "user" does not stop: reduced motion shows them at once.
  const reduce = useReducedMotion();
  // First show: the bars rise one after another. Every later change (cause, area) is one beat, all together.
  const [introDone, setIntroDone] = useState(false);
  const barTransition = (i: number) =>
    reduce
      ? { duration: 0 }
      : introDone
        ? { duration: DUR.data, ease: EASE_IN_OUT }
        : { duration: 0.4, ease: EASE_OUT, delay: stagger(i, 0.035) };
  const barsRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ anchor: number; moved: boolean; shift: boolean } | null>(null);

  const indexAt = (clientX: number) => {
    const r = barsRef.current?.getBoundingClientRect();
    if (!r || !n) return 0;
    return Math.max(0, Math.min(n - 1, Math.floor(((clientX - r.left) / r.width) * n)));
  };
  const pick = (i: number, extend: boolean) => {
    const y = data[i]?.year;
    if (y === undefined) return;
    if (extend) setPeriod({ from: Math.min(period.from, y), to: Math.max(period.to, y) });
    else if (period.from === y && period.to === y) setPeriod(full);
    else setPeriod({ from: y, to: y });
  };

  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !n) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { anchor: indexAt(e.clientX), moved: false, shift: e.shiftKey };
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const i = indexAt(e.clientX);
    if (e.pointerType === 'mouse') setHover(i);
    const d = drag.current;
    if (!d) return;
    if (i !== d.anchor) d.moved = true;
    if (d.moved) {
      const a = data[Math.min(d.anchor, i)].year;
      const b = data[Math.max(d.anchor, i)].year;
      if (a !== period.from || b !== period.to) setPeriod({ from: a, to: b });
    }
  };
  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (d && !d.moved) pick(d.anchor, d.shift);
  };
  // Pointer clicks are handled above (they may be drags); a click with detail 0 comes from the keyboard.
  const onKeyClick = (i: number) => (e: MouseEvent<HTMLButtonElement>) => {
    if (e.detail === 0) pick(i, e.shiftKey);
  };
  const onKey = (i: number) => (e: KeyboardEvent<HTMLButtonElement>) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = barsRef.current?.querySelectorAll<HTMLButtonElement>('button')[i + step];
    next?.focus();
  };

  const shown = hover !== null ? data[hover] : null;
  // A failed load must not look like a run with no loss: no empty bars, one line with Retry instead.
  const failed = !!sel.error;

  return (
    <div data-tour="year-bars" className="flex min-w-0 flex-1 flex-col">
      <div className="flex h-7 min-w-0 items-center gap-3 max-2xl:gap-2">
        <PlayYears years={data.map((d) => d.year)} />
        <h2 className="shrink-0 text-[20px] leading-7 font-bold tracking-[-0.01em] text-ink max-2xl:text-[18px]">Loss by year</h2>
        {/* the period, or the hovered year; the title itself never changes */}
        <p className="line min-w-0 flex-1 text-[13px] leading-[18px] font-medium text-ink-3" aria-live="polite">
          {shown ? (
            <>
              <span className="num font-semibold text-ink-2">{shown.year}</span> · <span className="num text-ink-2">{formatArea(shown.ha)}</span>{' '}
              · <span className="num">{formatInt(shown.n)}</span> {plural(shown.n, 'site', 'sites')}
            </>
          ) : (
            <>
              <span className="num font-semibold text-ink-2">{formatPeriod(period)}</span>
              {/* brief §3.1: a loss year compares two summers, so say which ones (CR-18: from 1536 px only) */}
              <span className="ml-2 max-2xl:hidden">
                summers <span className="num">{formatSummers(period)}</span>
              </span>
            </>
          )}
        </p>
        {narrowed ? (
          <button
            type="button"
            onClick={() => setPeriod(full)}
            title="All years"
            // below 1536 px only the icon shows (the name stays for screen readers), so the period is not cut at 1280
            className="-my-1 inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[13px] font-semibold text-forest outline-none transition-colors duration-(--duration-hover) hover:bg-sage focus-visible:ring-2 focus-visible:ring-ring max-2xl:size-7 max-2xl:justify-center max-2xl:px-0"
          >
            <RotateCcw className="size-4 shrink-0 2xl:hidden" aria-hidden />
            <span className="max-2xl:sr-only">All years</span>
          </button>
        ) : null}
      </div>

      {/* bars and year labels keep their height in every state, so the panel never jumps */}
      <div className="relative">
        {failed ? (
          <div className="mt-1 h-[56px]" aria-hidden />
        ) : sel.isLoading ? (
          <Skeleton className="mt-1.5 h-[56px] w-full rounded-xl bg-ink/[0.05]" />
        ) : (
          <div
            ref={barsRef}
            role="group"
            aria-label="Loss years: click one, Shift-click to add a range"
            // the old "Click or drag across the years" line, now a tooltip on the chart
            title="Click a year to see it alone, or drag across the years"
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={() => (drag.current = null)}
            onPointerLeave={() => setHover(null)}
            className="relative mt-1 flex h-[56px] cursor-pointer touch-none items-end border-b border-ink/15 select-none"
          >
            {data.map((d, i) => {
              const inPeriod = d.year >= period.from && d.year <= period.to;
              const h = top > 0 && d.ha > 0 ? Math.max((d.ha / top) * BAR_MAX, 3) : 0;
              const label = i === hover || (hover === null && i === peak);
              return (
                <button
                  key={d.year}
                  type="button"
                  data-tour={`year-${d.year}`}
                  tabIndex={0}
                  aria-pressed={inPeriod}
                  aria-label={`${d.year}: ${formatArea(d.ha)}, ${formatInt(d.n)} ${plural(d.n, 'site', 'sites')}`}
                  onClick={onKeyClick(i)}
                  onKeyDown={onKey(i)}
                  onFocus={() => setHover(i)}
                  onBlur={() => setHover(null)}
                  className="group/bar relative flex h-full flex-1 flex-col items-center justify-end rounded-t-lg px-[6px] outline-none focus-visible:bg-sage/70 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                >
                  <AnimatePresence>
                    {label ? (
                      <motion.span
                        key="v"
                        initial={{ opacity: 0, y: 3 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: 3 }}
                        transition={{ duration: DUR.hover, ease: EASE_OUT }}
                        className="num pointer-events-none absolute text-[12px] leading-none font-semibold whitespace-nowrap text-ink-2"
                        style={{ bottom: h + 4 }}
                      >
                        {short(d.ha)}
                      </motion.span>
                    ) : null}
                  </AnimatePresence>
                  <motion.span
                    className={cn(
                      'block w-full max-w-[28px] rounded-t-[6px] ring-1 ring-ink/10 ring-inset transition-[background-color,filter] duration-(--duration-hover)',
                      inPeriod ? (hover === i ? 'brightness-90' : '') : hover === i ? 'bg-ink/25' : 'bg-ink/12',
                    )}
                    style={inPeriod ? { backgroundColor: yearColors[d.year] } : undefined}
                    initial={reduce ? false : { height: 0 }}
                    animate={{ height: h }}
                    transition={barTransition(i)}
                    onAnimationComplete={introDone ? undefined : () => setIntroDone(true)}
                  />
                </button>
              );
            })}
          </div>
        )}
        <div className={cn('mt-1 flex', failed && 'invisible')} aria-hidden>
          {data.map((d) => (
            <span
              key={d.year}
              className={cn(
                'num flex-1 text-center text-[12px] leading-4 transition-colors duration-(--duration-hover)',
                d.year >= period.from && d.year <= period.to ? 'font-semibold text-ink-2' : 'text-ink-3',
              )}
            >
              {d.year}
            </span>
          ))}
        </div>
        {failed ? (
          <motion.p
            role="alert"
            className="absolute inset-0 flex items-center gap-2 text-[13px] text-ink-2"
            initial={reduce ? false : { opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: DUR.panel, ease: EASE_OUT }}
          >
            <TriangleAlert className="size-4 shrink-0 text-destructive" aria-hidden />
            <span className="line min-w-0">Loss by year didn't load</span>
            <Button variant="outline" size="sm" className="ml-auto h-7 rounded-full" onClick={() => sel.refetch()}>
              Retry
            </Button>
          </motion.p>
        ) : null}
      </div>
    </div>
  );
}
