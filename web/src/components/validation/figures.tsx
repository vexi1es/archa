// Building blocks of the Validation screen. A number is typeset as three separate elements: the value, its
// 95 % interval and the "k of n" it rests on; a status is a small note under them, never a prefix. A metric
// without an interval (an unbounded recall) shows no value at all: "not measured" and the count it rests on.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { animate, motion, useInView, useReducedMotion } from 'motion/react';
import type { Metric } from '@/api/types';
import { MINI, Sketch, type SketchName } from '@/components/sketch';
import { DUR, EASE_OUT } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { PRINT_SHOW, REVEAL, VIEWPORT } from './PageShell';

export const ok = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

/** Validation outcome colours of the design system: lime confirmed, magenta (--loss) false alarm, satellite unclear. */
export const OUTCOME = { yes: 'fill-signal', no: 'fill-[#df63a4]', unclear: 'fill-satellite/60' } as const;

/** A number that counts up once when it comes into view; the final text is what screen readers get. */
export function Count({ value, format = (x) => String(Math.round(x)), className }: { value: number; format?: (x: number) => string; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, VIEWPORT);
  const reduce = useReducedMotion();
  const [shown, setShown] = useState(reduce ? value : 0);
  useEffect(() => {
    if (!inView || reduce) {
      if (reduce) setShown(value);
      return;
    }
    const c = animate(0, value, { duration: 0.7, ease: EASE_OUT, onUpdate: setShown });
    return () => c.stop();
  }, [inView, value, reduce]);
  return (
    <span ref={ref} className={className}>
      <span aria-hidden>{format(shown)}</span>
      <span className="sr-only">{format(value)}</span>
    </span>
  );
}

/** Two decimals; a tiny share keeps one significant digit (0.0004, not 0.00). */
export function dec(x: number): string {
  return x !== 0 && Math.abs(x) < 0.005 ? x.toPrecision(1) : x.toFixed(2);
}

const STATUS_NOTE: Record<string, string> = {
  n_too_small: 'Too few points for a firm number',
  indicative: 'Indicative only: fewer than 10 points',
  not_measured: 'Not measured yet',
  ai_read: 'Every label behind it is AI-read: an experiment, not validation',
  partly_ai_read: 'Some labels behind it are AI-read: not validation',
};

/** A number with any AI-read label behind it (amendment 19): never printed as a result. */
export const aiRead = (m: Metric | null | undefined): boolean => m?.status === 'ai_read' || m?.status === 'partly_ai_read';

export function statusNote(m: Metric | null | undefined): string | null {
  if (!m) return STATUS_NOTE.not_measured;
  return m.status === 'measured' ? null : (STATUS_NOTE[m.status] ?? null);
}

/** Value / interval / k of n, from one metric of the run. */
export function Figure({
  label,
  metric,
  unit = 'points',
  size = 'md',
  requireInterval = false,
  note,
  className,
}: {
  label: ReactNode;
  metric: (Metric & { k?: number; n?: number }) | null | undefined;
  /** what n counts: "points", "loss points" */
  unit?: string;
  size?: 'lg' | 'md' | 'sm';
  /** recall and F1: no value without an interval */
  requireInterval?: boolean;
  /** an extra small line (replaces the status note when given) */
  note?: ReactNode;
  className?: string;
}) {
  const m = metric ?? null;
  const hasCi = !!m && ok(m.lo) && ok(m.hi);
  const ai = aiRead(m);
  const show = !!m && !ai && ok(m.value) && m.status !== 'not_measured' && (!requireInterval || hasCi);
  const kn =
    show && m && ok(m.k) && ok(m.n) && m.n > 0 ? (
      <>
        <span className="font-semibold text-ink tabular-nums">{m.k}</span> of <span className="font-semibold text-ink tabular-nums">{m.n}</span>{' '}
        {unit}
      </>
    ) : !ai && m && ok(m.n) && m.n > 0 ? (
      <>
        rests on <span className="font-semibold text-ink tabular-nums">{m.n}</span> {unit}
      </>
    ) : null;
  const big = { lg: 'text-[52px] sm:text-[60px] 2xl:text-[68px]', md: 'text-[40px] 2xl:text-[46px]', sm: 'text-[30px]' }[size];
  const small = statusNote(m);
  return (
    <div className={cn('min-w-0', className)}>
      <p className="line text-[14px] leading-5 font-bold text-ink-2 2xl:text-[15px]">{label}</p>
      {show ? (
        <div className="mt-1.5 flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
          <Count value={m!.value!} format={(x) => (m!.value! < 0.005 ? dec(m!.value!) : x.toFixed(2))} className={cn('leading-none font-extrabold tracking-[-0.03em] text-forest tabular-nums', big)} />
          {hasCi ? (
            <span className="text-[15px] leading-6 whitespace-nowrap text-ink-2 tabular-nums" title="95 % interval">
              <span className="sr-only">95 % interval </span>
              {dec(m!.lo!)}–{dec(m!.hi!)}
            </span>
          ) : null}
        </div>
      ) : (
        <p
          className={cn(
            'mt-1.5 leading-none font-extrabold tracking-[-0.02em] text-ink-3',
            size === 'lg' ? 'text-[34px]' : size === 'md' ? 'text-[26px]' : 'text-[20px]',
          )}
        >
          {ai ? 'Not validation' : 'Not measured'}
        </p>
      )}
      {kn ? <p className="mt-2 text-[14px] leading-5 text-ink-2">{kn}</p> : null}
      {ai ? (
        <p className="mt-1 text-[12.5px] leading-[18px] text-ink-3">{small}</p>
      ) : note !== undefined ? (
        note ? <p className="mt-1 text-[12.5px] leading-[18px] text-ink-3">{note}</p> : null
      ) : show && small ? (
        <p className="mt-1 text-[12.5px] leading-[18px] text-ink-3">{small}</p>
      ) : null}
    </div>
  );
}

export type PinState = 'yes' | 'no' | 'unclear' | 'open' | 'ai';

/** One disc per sample point. Lime with a dashed ring: loss confirmed by people. Open: not labelled yet. */
export function PinRow({
  pins,
  size = 26,
  label,
  className,
  muted = false,
  columns,
  tour,
  breathe = false,
}: {
  /** data-tour anchor (NIGHT/tour_contract.md) */
  tour?: string;
  /** waiting pins breathe very slightly, in a slow stagger, so a pending page is not a frozen frame */
  breathe?: boolean;
  pins: PinState[];
  size?: number;
  label: string;
  className?: string;
  /** quieter outlines (controls, the AI reading) */
  muted?: boolean;
  /** a fixed grid instead of wrapping, so no row ends with an orphan */
  columns?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, VIEWPORT);
  // people's outcomes fill one by one (40 ms apart, 300 ms each); waiting pins just appear
  const outcomes = pins.some((p) => p === 'yes' || p === 'no' || p === 'unclear');
  const reduce = useReducedMotion();
  const step = outcomes ? 0.04 : Math.min(0.03, 1.2 / Math.max(pins.length, 1));
  return (
    <div
      ref={ref}
      data-tour={tour}
      role="img"
      aria-label={label}
      className={cn(columns ? 'grid w-max gap-[5px] sm:gap-1.5' : 'flex flex-wrap gap-[5px] sm:gap-1.5', className)}
      style={columns ? { gridTemplateColumns: `repeat(${columns}, ${size}px)` } : undefined}
    >
      {pins.map((p, i) => (
        <motion.span
          key={i}
          aria-hidden
          className={cn('relative block shrink-0', PRINT_SHOW)}
          style={{ width: size, height: size }}
          initial={outcomes ? { opacity: 0, scale: 0.6 } : { opacity: 0, y: 6, scale: 0.85 }}
          animate={inView ? { opacity: 1, y: 0, scale: 1 } : undefined}
          transition={{ duration: outcomes ? 0.3 : DUR.panel + 0.06, ease: EASE_OUT, delay: 0.1 + i * step }}
        >
          {breathe && p === 'open' && !reduce ? (
            <motion.span
              aria-hidden
              className="absolute inset-0 rounded-full bg-forest/10"
              initial={{ opacity: 0 }}
              animate={inView ? { opacity: [0, 1, 0] } : undefined}
              transition={{ duration: 3.6, ease: 'easeInOut', repeat: Infinity, delay: 1.2 + (i % 61) * 0.09 }}
            />
          ) : null}
          <svg viewBox="0 0 48 48" className="absolute inset-0 size-full overflow-visible">
            <circle
              cx="24"
              cy="24"
              r="22.5"
              strokeWidth={1.5}
              vectorEffect="non-scaling-stroke"
              strokeDasharray={p === 'yes' || p === 'open' ? '3.2 2.6' : undefined}
              className={cn(
                p === 'yes' && cn(OUTCOME.yes, 'stroke-ink'),
                p === 'no' && cn(OUTCOME.no, 'stroke-ink/35'),
                p === 'unclear' && cn(OUTCOME.unclear, 'stroke-ink/20'),
                p === 'open' && (muted ? 'fill-transparent stroke-ink/25' : 'fill-sage stroke-forest/45'),
                p === 'ai' && 'fill-paper stroke-ink/60',
              )}
            />
          </svg>
          {p === 'unclear' ? (
            <span className="absolute inset-0 grid place-items-center text-[11px] font-extrabold text-ink">?</span>
          ) : (
            <img
              src={MINI.pin}
              alt=""
              draggable={false}
              className={cn(
                'absolute inset-[16%] size-[68%] select-none',
                p === 'yes' || p === 'ai' || p === 'no' ? 'opacity-100' : muted ? 'opacity-20' : 'opacity-40',
              )}
            />
          )}
        </motion.span>
      ))}
    </div>
  );
}

/** Small legend key matching a pin state. */
export function PinKey({ state, children }: { state: PinState; children: ReactNode }) {
  return (
    <span className="flex min-w-0 items-center gap-2 whitespace-nowrap">
      <svg viewBox="0 0 48 48" className="size-3.5 shrink-0 overflow-visible" aria-hidden>
        <circle
          cx="24"
          cy="24"
          r="22"
          strokeWidth={1.5}
          vectorEffect="non-scaling-stroke"
          strokeDasharray={state === 'yes' || state === 'open' ? '3 2.5' : undefined}
          className={cn(
            state === 'yes' && cn(OUTCOME.yes, 'stroke-ink'),
            state === 'no' && cn(OUTCOME.no, 'stroke-ink/40'),
            state === 'unclear' && cn(OUTCOME.unclear, 'stroke-ink/25'),
            state === 'open' && 'fill-sage stroke-forest/50',
            state === 'ai' && 'fill-paper stroke-ink/60',
          )}
        />
      </svg>
      {children}
    </span>
  );
}

/** A row of counts: big number over a one-line label. */
export function CountTiles({ items, className }: { items: { label: string; value: number | null | undefined; accent?: boolean; tone?: PinState }[]; className?: string }) {
  return (
    <dl className={cn('grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:@4xl:grid-cols-5', className)}>
      {items.map((it) => (
        <div key={it.label} className={cn('flex min-h-[92px] min-w-0 flex-col justify-between rounded-2xl px-4 pt-3.5 pb-3.5', it.accent ? 'bg-signal' : 'bg-sage')}>
          <dd className="text-[30px] leading-none font-extrabold tracking-[-0.03em] text-ink tabular-nums">
            {ok(it.value) ? <Count value={it.value} /> : '–'}
          </dd>
          <dt className="mt-2 flex min-w-0 items-center gap-2 text-[13px] leading-5 font-semibold text-ink-2" title={it.label}>
            {it.tone ? <PinKey state={it.tone}>{''}</PinKey> : null}
            <span className="line">{it.label}</span>
          </dt>
        </div>
      ))}
    </dl>
  );
}

export interface Step {
  icon: SketchName;
  title: string;
  body: ReactNode;
}

/** The protocol as a connected sequence: a lime line draws through the numbered stops, the cards follow it. */
export function StepFlow({ steps }: { steps: Step[] }) {
  const ref = useRef<HTMLOListElement>(null);
  const inView = useInView(ref, VIEWPORT);
  const per = 0.22;
  return (
    <ol ref={ref} className="relative grid gap-4 lg:@4xl:grid-cols-4 lg:@4xl:gap-5">
      {/* the line: across on wide screens, down on narrow ones */}
      <motion.span
        aria-hidden
        className={cn('absolute top-[22px] right-[calc(25%-38px)] left-[22px] hidden h-[3px] origin-left rounded-full bg-forest/30 lg:@4xl:block', PRINT_SHOW)}
        initial={{ scaleX: 0 }}
        animate={inView ? { scaleX: 1 } : undefined}
        transition={{ duration: per * steps.length, ease: 'linear', delay: 0.1 }}
      />
      <motion.span
        aria-hidden
        className={cn('absolute top-[22px] bottom-10 left-[21px] w-[3px] origin-top rounded-full bg-forest/30 lg:@4xl:hidden', PRINT_SHOW)}
        initial={{ scaleY: 0 }}
        animate={inView ? { scaleY: 1 } : undefined}
        transition={{ duration: per * steps.length, ease: 'linear', delay: 0.1 }}
      />
      {steps.map((s, i) => (
        <li key={s.title} className="relative flex min-w-0 gap-4 lg:@4xl:flex-col">
          <motion.span
            aria-hidden
            className={cn(
              'num relative z-10 grid size-[46px] shrink-0 place-items-center rounded-full bg-forest text-[16px] font-semibold text-signal ring-4 ring-background',
              PRINT_SHOW,
            )}
            initial={{ scale: 0.6, opacity: 0 }}
            animate={inView ? { scale: 1, opacity: 1 } : undefined}
            transition={{ type: 'spring', stiffness: 420, damping: 22, delay: 0.1 + i * per }}
          >
            {i + 1}
          </motion.span>
          <motion.div
            className={cn('flex min-w-0 flex-1 flex-col gap-3 rounded-3xl bg-sage p-5 sm:p-6', PRINT_SHOW)}
            initial={{ opacity: 0, y: 10 }}
            animate={inView ? { opacity: 1, y: 0 } : undefined}
            transition={{ ...REVEAL, delay: 0.16 + i * per }}
          >
            <div className="flex min-w-0 items-center gap-3.5">
              <Sketch name={s.icon} size={56} className="size-12 2xl:size-14" />
              <h3 className="min-w-0 text-[18px] leading-tight font-extrabold tracking-[-0.01em] text-ink 2xl:text-[20px]">
                {s.title}
              </h3>
            </div>
            <div className="text-[14.5px] leading-6 text-ink-2 2xl:text-[15px]">{s.body}</div>
          </motion.div>
        </li>
      ))}
    </ol>
  );
}

/** A sage panel. */
export function Panel({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('min-w-0 rounded-3xl bg-sage p-6 sm:p-8', className)}>{children}</div>;
}

/** Rows of a small table that stay one line each on a phone: the name on top, the figures under it. */
export function Rows<T>({
  head,
  rows,
  name,
  cells,
  template,
}: {
  head: string[];
  rows: T[];
  name: (r: T) => ReactNode;
  cells: (r: T) => ReactNode[];
  /** grid-template-columns of the figure cells on wide screens */
  template: string;
}) {
  return (
    <div role="table" className="min-w-0 border-t-2 border-ink">
      <div
        role="row"
        className="hidden gap-4 border-b border-ink/10 py-2.5 text-[12.5px] leading-5 font-bold text-ink-3 lg:@3xl:grid"
        style={{ gridTemplateColumns: `minmax(0,1.6fr) ${template}` }}
      >
        {head.map((h, i) => (
          <span role="columnheader" key={i} className="line">
            {h}
          </span>
        ))}
      </div>
      {rows.map((r, i) => (
        <div
          role="row"
          key={i}
          className="grid gap-x-4 gap-y-1.5 border-b border-ink/10 py-3.5 lg:@3xl:items-baseline [&>*]:min-w-0 lg:@3xl:[grid-template-columns:var(--cols)]"
          style={{ ['--cols' as string]: `minmax(0,1.6fr) ${template}` }}
        >
          <span role="cell" className="line text-[15px] leading-6 font-bold text-ink">
            {name(r)}
          </span>
          <div className="flex min-w-0 flex-wrap gap-x-5 gap-y-1 lg:@3xl:contents">
            {cells(r).map((c, j) => (
              <span role="cell" key={j} className="min-w-0 text-[14.5px] leading-6 text-ink-2">
                <span className="mr-1.5 text-[12px] text-ink-3 lg:@3xl:hidden">{head[j + 1]}</span>
                {c}
              </span>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** "0.74 · 0.60–0.83 · 38 of 51" as three spans, for table cells. */
export function Inline({ metric, requireInterval = false }: { metric: (Metric & { k?: number; n?: number }) | null | undefined; requireInterval?: boolean }) {
  const m = metric;
  const hasCi = !!m && ok(m.lo) && ok(m.hi);
  if (aiRead(m)) return <span className="text-ink-3">AI-read, not validation</span>;
  if (!m || !ok(m.value) || m.status === 'not_measured' || (requireInterval && !hasCi)) {
    return (
      <span className="text-ink-3">
        not measured
        {m && ok(m.n) && m.n > 0 ? (
          <>
            {' '}
            (<span className="num">{m.n}</span> pts)
          </>
        ) : null}
      </span>
    );
  }
  return (
    <span className="inline-flex flex-wrap items-baseline gap-x-2">
      <span className="num font-semibold text-ink">{dec(m.value)}</span>
      {hasCi ? (
        <span className="num text-[13px] whitespace-nowrap text-ink-3" title="95 % interval">
          {dec(m.lo!)}–{dec(m.hi!)}
        </span>
      ) : null}
      {ok(m.k) && ok(m.n) ? (
        <span className="text-[13px] whitespace-nowrap text-ink-3">
          <span className="num">{m.k}</span> of <span className="num">{m.n}</span>
        </span>
      ) : null}
      {m.status === 'n_too_small' || m.status === 'indicative' ? (
        <span className="text-[13px] whitespace-nowrap text-ink-3">{m.status === 'n_too_small' ? 'n too small' : 'indicative'}</span>
      ) : null}
    </span>
  );
}
