// Under the map: the funnel from NDVI change to loss for the area, and loss by year. The year bars ARE the period filter:
// click a year to look at it alone (again for every year), drag across bars for a range, Shift-click to extend.
// Each bar is a button, so the keyboard does the same (Enter, Shift+Enter). The same period goes to the list,
// the headline and the export.
import { useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useMeta, useStats } from '@/api/client';
import { CountUp } from '@/components/CountUp';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { forestFor, isCustomArea } from '@/lib/forest';
import { formatArea, formatInt, formatPeriod, formatSummers } from '@/lib/format';
import { DUR, EASE_IN_OUT, EASE_OUT, stagger } from '@/lib/motion';
import { areaLabel, type Period } from '@/lib/select';
import { DEFAULT_LOSS_YEARS, useSelection } from '@/lib/useSelection';
import { cn } from '@/lib/utils';
import { useUi } from '@/store/ui';
import { yearPalette } from '@/lib/colors';
import { useEffect } from 'react';
import { Pause, Play, TriangleAlert } from 'lucide-react';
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
      className={cn(
        '-my-1 grid size-7 shrink-0 place-items-center rounded-full outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-3.5',
        playing ? 'bg-ink text-ivory' : 'bg-signal text-ink hover:bg-[#bde65c]',
      )}
    >
      {playing ? <Pause className="fill-current" aria-hidden /> : <Play className="ml-px fill-current" aria-hidden />}
    </button>
  );
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
/** Short value label above a bar: "12.3", "0.42", "1,204". */
const short = (ha: number) => (ha === 0 ? '0' : ha >= 100 ? formatInt(ha) : ha >= 10 ? ha.toFixed(1) : ha.toFixed(2));
const BAR_MAX = 40;
/** Forest totals are thousands of hectares: always "61,003.97 ha" (formatArea would show m² while counting up). */
// one decimal, as the headline: people read 93.2; two decimals only in tables and exports
const haText = (ha: number) => `${ha.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} ha`;

export function ForestTimeline() {
  return (
    <section
      aria-label="Forest and loss by year"
      className="flex min-h-0 shrink-0 items-stretch gap-5 rounded-3xl border bg-paper px-5 py-3 max-sm:flex-col 2xl:py-4"
    >
      <ForestStat />
      <div className="w-px shrink-0 self-stretch bg-ink/10 max-sm:hidden" aria-hidden />
      <LossByYear />
    </section>
  );
}

/** The task-minimum mask is "summer NDVI ≥ 0.45": it includes meadows and fields, so it is not a forest area. */
const MASK_NOTE = (f2018: number | null, f2025: number | null) =>
  `Task-minimum mask (summer NDVI ≥ 0.45, includes meadows and fields): ${f2018 === null ? '—' : formatInt(f2018)} ha in 2018, ` +
  `${f2025 === null ? '—' : formatInt(f2025)} ha in 2025. Not a forest area.`;

/**
 * From NDVI change to loss (the run's funnel, all loss years): plain NDVI differencing with our first thresholds,
 * then woody land seen in one summer (v2), then the product: forest lost and held two summers (v3).
 * Each row narrows the one above; the last is the map. Districts and protected areas have their own figures.
 */
function ForestStat() {
  const stats = useStats();
  const area = useUi((s) => s.area);
  const forest = forestFor(area, stats.data);
  const custom = isCustomArea(area);
  const f = forest?.funnel;
  // the last row is the very sum the headline shows (the sites of this area and these years), never a second figure
  const sel = useSelection();
  const rows = f
    ? [
        { key: 'funnel-baseline', label: 'NDVI drop only', ha: f.baseline, tip: 'Summer NDVI ≥ 0.45 in 2018 and a drop of ≥ 0.15 by 2025 (task baseline)' },
        { key: 'funnel-v2', label: 'Woody land, one summer', ha: f.v2, tip: 'Baseline on woody land, outside cropland (v2, rejected after a blind check)' },
        { key: 'funnel-v3', label: 'Held two summers', ha: sel.isLoading ? f.v3 : sel.summary.areaHa, tip: 'Forest in 2018, not forest in 2024 and 2025 (v3, the map): the sites counted in the headline' },
      ]
    : [];

  return (
    <div
      data-tour="funnel"
      // a drawn area has no run totals: the block shrinks to one short note and the year bars take the room
      className={cn('flex shrink-0 flex-col justify-center', custom ? 'w-[150px]' : 'w-[236px] 2xl:w-[270px]')}
      title={forest ? MASK_NOTE(forest.f2018, forest.f2025) : undefined}
    >
      <p className="caps line text-forest">From NDVI change to loss</p>
      {stats.error && !custom ? (
        <p className="mt-1.5 text-[12px] leading-5 text-ink-3">
          Loss totals didn't load.{' '}
          <button type="button" onClick={() => void stats.refetch()} className="font-semibold text-forest underline-offset-2 hover:underline">
            Retry
          </button>
        </p>
      ) : custom ? (
        <p className="mt-1.5 text-[12px] leading-[18px] text-ink-3" title="Run totals exist for districts and protected areas">
          Run totals only, not for {area?.type === 'polygon' ? 'a drawn area' : `the ${areaLabel(area).toLowerCase()}`}
        </p>
      ) : forest === undefined ? (
        <div className="mt-2 flex flex-col gap-1.5">
          <Skeleton className="h-4 w-40 rounded-md bg-ink/[0.07]" />
          <Skeleton className="h-4 w-36 rounded-md bg-ink/[0.07]" />
          <Skeleton className="h-4 w-32 rounded-md bg-ink/[0.07]" />
        </div>
      ) : !rows.some((r) => r.ha !== null) ? (
        <p className="mt-1.5 line text-[12px] text-ink-3">Not computed for this area yet</p>
      ) : (
        <dl className="mt-1.5 grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-0.5">
          {rows.map((r, i) => {
            const last = i === rows.length - 1;
            return (
              <div key={r.label} className="contents" title={r.tip}>
                <dt className={cn('line text-[12px]', last ? 'font-semibold text-ink' : 'text-ink-3')}>{r.label}</dt>
                <dd data-tour={r.key} className={cn('num line text-right', last ? 'text-[15px] font-semibold text-forest' : 'text-[13.5px] text-ink-2')}>
                  {r.ha === null ? '—' : last ? <CountUp value={r.ha} format={haText} /> : `${formatInt(r.ha)} ha`}
                </dd>
              </div>
            );
          })}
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
  const peak = data.findIndex((d) => d.ha === top && top > 0);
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
      <div className="flex h-5 min-w-0 items-center gap-3">
        <PlayYears years={data.map((d) => d.year)} />
        <p className="caps line min-w-0 flex-1 text-forest" aria-live="polite">
          {shown ? (
            <>
              <span className="num">{shown.year}</span>
              <span className="tracking-normal text-ink-3 normal-case">
                {' '}
                · <span className="num text-ink-2">{formatArea(shown.ha)}</span> · <span className="num">{formatInt(shown.n)}</span>{' '}
                {plural(shown.n, 'site', 'sites')}
              </span>
            </>
          ) : (
            <>
              Loss by year <span className="px-1 text-ink-3/70">·</span>
              <span className="num">{formatPeriod(period)}</span>
              {/* brief §3.1: a loss year compares two summers, so say which ones */}
              <span className="ml-2 text-[12px] font-normal tracking-normal text-ink-3 normal-case">
                summers <span className="num">{formatSummers(period)}</span>
              </span>
            </>
          )}
        </p>
        {narrowed ? (
          <button
            type="button"
            onClick={() => setPeriod(full)}
            className="shrink-0 rounded-full px-2 text-[12px] font-semibold text-forest outline-none hover:bg-sage focus-visible:ring-2 focus-visible:ring-ring"
          >
            All years
          </button>
        ) : failed ? null : (
          <span className="shrink-0 text-[12px] text-ink-3 max-2xl:hidden">Click or drag across the years</span>
        )}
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
            aria-label="Loss years: pick one or Shift to extend"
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
                  data-tour={`year-${d.year}`}
                  type="button"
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
                        className="num pointer-events-none absolute text-[11px] leading-none font-semibold text-ink-2"
                        style={{ bottom: h + 4 }}
                      >
                        {short(d.ha)}
                      </motion.span>
                    ) : null}
                  </AnimatePresence>
                  <motion.span
                    className={cn(
                      'block w-full max-w-[46px] rounded-t-[5px] ring-1 ring-ink/10 ring-inset transition-[background-color,filter] duration-(--duration-hover)',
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
                'num flex-1 text-center text-[11px] transition-colors duration-(--duration-hover)',
                d.year >= period.from && d.year <= period.to ? 'font-semibold text-ink-2' : 'text-ink-3/55',
              )}
            >
              {d.year}
            </span>
          ))}
        </div>
        {failed ? (
          <motion.p
            role="alert"
            className="absolute inset-0 flex items-center gap-2 text-[13.5px] text-ink-2"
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
