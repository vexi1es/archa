// Under the map: forest 2018 → 2025 for the area, and loss by year. The year bars ARE the period filter:
// click a year to look at it alone (again for every year), drag across bars for a range, Shift-click to extend.
// Each bar is a button, so the keyboard does the same (Enter, Shift+Enter). The same period goes to the list,
// the headline and the export.
import { useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Info, TriangleAlert } from 'lucide-react';
import { useMeta, useStats } from '@/api/client';
import { CountUp } from '@/components/CountUp';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { forestFor, isCustomArea } from '@/lib/forest';
import { formatArea, formatHa, formatInt, formatPeriod, formatSummers } from '@/lib/format';
import { DUR, EASE_IN_OUT, EASE_OUT, stagger } from '@/lib/motion';
import { areaLabel, type Period } from '@/lib/select';
import { DEFAULT_LOSS_YEARS, useSelection } from '@/lib/useSelection';
import { cn } from '@/lib/utils';
import { useUi } from '@/store/ui';

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
/** Short value label above a bar: "12.3", "0.42", "1,204". */
const short = (ha: number) => (ha === 0 ? '0' : ha >= 100 ? formatInt(ha) : ha >= 10 ? ha.toFixed(1) : ha.toFixed(2));
const BAR_MAX = 40;
/** Forest totals are thousands of hectares: always "61,003.97 ha" (formatArea would show m² while counting up). */
const haText = (ha: number) => `${formatHa(ha)} ha`;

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

function ForestStat() {
  const stats = useStats();
  const area = useUi((s) => s.area);
  const forest = forestFor(area, stats.data);
  const custom = isCustomArea(area);

  return (
    <div className="flex w-[196px] shrink-0 flex-col justify-center 2xl:w-[230px]">
      <p className="caps flex items-center gap-1.5 text-forest">
        <span className="line min-w-0">Forest 2018 → 2025</span>
        {/* 2018 − 2025 here is not the headline loss; say so where a juror would subtract the two. */}
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label="About these two numbers"
              className="-my-1 grid size-5 shrink-0 place-items-center rounded-full text-ink-3 outline-none transition-colors duration-(--duration-hover) hover:text-ink-2 focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Info className="size-3.5" aria-hidden />
            </button>
          </TooltipTrigger>
          <TooltipContent side="top" className="max-w-[280px] text-pretty">
            Two separate forest maps, one for each summer. Their difference is not the loss: forest loss is the sum of
            the loss patches.
          </TooltipContent>
        </Tooltip>
      </p>
      {stats.error && !custom ? (
        // Same two rows as the numbers, so the block keeps its height; "—" instead of a total that looks real.
        <div role="alert" className="mt-1.5">
          <span className="sr-only">Forest totals didn't load.</span>
          <dl className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-0.5">
            <dt className="num text-[12px] text-ink-3">2018</dt>
            <dd className="num text-[16px] leading-6 font-semibold text-ink-3">—</dd>
            <dt className="num text-[12px] text-ink-3">2025</dt>
            <dd className="flex min-w-0 items-center gap-2">
              <span className="num text-[16px] leading-6 font-semibold text-ink-3">—</span>
              <Button
                variant="outline"
                size="sm"
                className="h-6 rounded-full px-2 text-[12px]"
                title="Forest totals didn't load"
                onClick={() => void stats.refetch()}
              >
                <TriangleAlert className="text-destructive" aria-hidden />
                Retry
              </Button>
            </dd>
          </dl>
        </div>
      ) : custom ? (
        <p className="mt-1.5 line text-[12.5px] text-ink-3" title="Forest totals exist for districts and protected areas">
          Not available for {area?.type === 'polygon' ? 'a drawn area' : `the ${areaLabel(area).toLowerCase()}`}
        </p>
      ) : forest === undefined ? (
        <div className="mt-2 flex flex-col gap-1.5">
          <Skeleton className="h-4 w-32 rounded-md bg-ink/[0.07]" />
          <Skeleton className="h-4 w-28 rounded-md bg-ink/[0.07]" />
        </div>
      ) : forest === null || (forest.f2018 === null && forest.f2025 === null) ? (
        <p className="mt-1.5 line text-[12.5px] text-ink-3">Not computed for this area yet</p>
      ) : (
        <dl className="mt-1.5 grid grid-cols-[auto_1fr] items-baseline gap-x-3 gap-y-0.5">
          <dt className="num text-[12px] text-ink-3">2018</dt>
          <dd className="num line text-[16px] font-semibold text-ink">
            {forest.f2018 === null ? '—' : <CountUp value={forest.f2018} format={haText} />}
          </dd>
          <dt className="num text-[12px] text-ink-3">2025</dt>
          <dd className="num line text-[16px] font-semibold text-forest">
            {forest.f2025 === null ? '—' : <CountUp value={forest.f2025} format={haText} />}
          </dd>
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
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="flex h-5 min-w-0 items-center gap-3">
        <p className="caps line min-w-0 flex-1 text-forest" aria-live="polite">
          {shown ? (
            <>
              <span className="num">{shown.year}</span>
              <span className="tracking-normal text-ink-3 normal-case">
                {' '}
                · <span className="num text-ink-2">{formatArea(shown.ha)}</span> · <span className="num">{formatInt(shown.n)}</span>{' '}
                {plural(shown.n, 'patch', 'patches')}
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
          <span className="shrink-0 text-[11.5px] text-ink-3 max-2xl:hidden">Click or drag across the years</span>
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
                  type="button"
                  tabIndex={0}
                  aria-pressed={inPeriod}
                  aria-label={`${d.year}: ${formatArea(d.ha)}, ${formatInt(d.n)} ${plural(d.n, 'patch', 'patches')}`}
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
                      'block w-full max-w-[46px] rounded-t-[5px] transition-colors duration-(--duration-hover)',
                      inPeriod ? (hover === i ? 'bg-[#2a6450]' : 'bg-forest') : hover === i ? 'bg-ink/25' : 'bg-ink/12',
                    )}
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
