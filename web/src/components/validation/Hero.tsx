// The top of the Validation screen, after deck slide 07 ("How often is Archa right?"): two rows of ten
// pictograms, map pins for precision and tree stumps for recall, filled to Archa's measured share
// ("8 of 10"), the same share for the simple method and the Hansen world map, and the target sketch.
// "X of 10" is the share rounded to the nearest tenth; the exact k/n and interval sit right under it.
// A metric that is not measured or has n too small fills nothing and reads as such, never "0 of 10".
import { Fragment, useRef, type ReactNode } from 'react';
import { motion, useInView } from 'motion/react';
import type { Metric, Validation } from '@/api/types';
import { EmptyState } from '@/components/States';
import { MINI, Sketch } from '@/components/sketch';
import { Skeleton } from '@/components/ui/skeleton';
import { formatInt, formatMetric } from '@/lib/format';
import { DUR, EASE_OUT } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { CountUp } from './CountUp';
import { asList, finite, outOfTen, rowOf, versionPlain } from './metric';
import { VIEWPORT } from './PageShell';

type LossRow = Validation['loss'][number];
type Compare = { name: string; metric: Metric | null | undefined };

/** The ten slots come in quickly, then the filled ones turn lime one by one while the number counts. */
const SLOT_STAGGER = 0.04;
const FILL_START = 0.2;
const FILL_STAGGER = 0.06;

const BONE = 'bg-ink/[0.06]';

export function ValidationHero({ v }: { v: Validation | null }) {
  const loading = v === null;
  const rows = v ? asList(v.loss) : [];
  const ours = rowOf(rows, 'improved');
  const others = (['baseline', 'hansen'] as const)
    .map((version) => rowOf(rows, version))
    .filter((r): r is LossRow => r !== undefined);
  const n = v && finite(v.n_points) && v.n_points > 0 ? v.n_points : null;

  const compare = (key: 'precision' | 'recall'): Compare[] =>
    others.map((r) => ({ name: versionPlain(r.version), metric: r[key] }));

  return (
    <div className="grid gap-12 lg:@4xl:grid-cols-[minmax(0,1fr)_auto] lg:@4xl:items-center lg:@4xl:gap-16">
      <div className="flex min-w-0 flex-col gap-12 2xl:gap-14">
        {v && !ours ? (
          <EmptyState title="Not measured" reason="This run reports no loss-detection scores for Archa." />
        ) : (
          <>
            <HeroRow
              label="When Archa marks forest loss"
              icon={MINI.pin}
              loading={loading}
              metric={ours?.precision}
              tail="are confirmed on high-resolution images."
              measure="Archa precision"
              compare={compare('precision')}
            />
            <HeroRow
              label="Of 10 loss sites marked by hand on high-resolution images"
              icon={MINI.stump}
              loading={loading}
              metric={ours?.recall}
              tail="are found by Archa."
              measure="Archa recall"
              compare={compare('recall')}
            />
          </>
        )}
      </div>
      <HeroAside n={n} loading={loading} />
    </div>
  );
}

function HeroRow({
  label,
  icon,
  loading,
  metric,
  tail,
  measure,
  compare,
}: {
  label: string;
  icon: string;
  loading: boolean;
  metric: Metric | null | undefined;
  /** the sentence after "8 of 10" */
  tail: string;
  /** "Archa precision", before the exact k/n and interval */
  measure: string;
  compare: Compare[];
}) {
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, VIEWPORT);
  const x = loading ? null : outOfTen(metric);

  return (
    <div ref={ref} className="@container min-w-0">
      <p className="caps text-forest">{label}</p>
      <div className="mt-4 flex flex-col items-start gap-4 @xl:flex-row @xl:items-center @xl:gap-7 2xl:mt-5">
        <Pictograms icon={icon} filled={x} shown={inView} loading={loading} />
        {loading ? (
          // an invisible "0 of 10" in the score's own type gives the exact box, so nothing moves when it lands (MO-09)
          <div
            aria-hidden
            className="relative shrink-0 text-[44px] leading-none font-extrabold tracking-[-0.03em] whitespace-nowrap sm:text-[52px] 2xl:text-[64px]"
          >
            <span className="invisible">
              <span className="num font-semibold tracking-[-0.05em]">0</span> of{' '}
              <span className="num font-semibold tracking-[-0.05em]">10</span>
            </span>
            <Skeleton className={cn('absolute inset-x-0 inset-y-[8%] rounded-lg', BONE)} />
          </div>
        ) : (
          <BigScore x={x} metric={metric} shown={inView} />
        )}
      </div>
      {loading ? (
        // one line box per text line below, same type sizes as the loaded text
        <div aria-hidden className="mt-4">
          <div className="flex h-[1lh] items-center text-[17px] leading-relaxed 2xl:text-lg">
            <Skeleton className={cn('h-4 w-[min(560px,90%)] rounded-md', BONE)} />
          </div>
          <div className="mt-1 flex h-[1lh] items-center text-[13px] leading-5 2xl:text-sm">
            <Skeleton className={cn('h-3 w-56 rounded-md', BONE)} />
          </div>
        </div>
      ) : (
        <>
          <p className="mt-4 text-[17px] leading-relaxed text-ink 2xl:text-lg">
            {x !== null ? `${tail} ` : null}
            <CompareLine items={compare} />
          </p>
          <p className="mt-1 text-[13px] leading-5 text-ink-3 2xl:text-sm">
            {measure} <span className="num">{formatMetric(metric)}</span>
          </p>
        </>
      )}
    </div>
  );
}

/** Ten slots; the first `filled` turn lime with a dashed ink ring, like a patch Archa marked. */
function Pictograms({
  icon,
  filled,
  shown,
  loading,
}: {
  icon: string;
  filled: number | null;
  shown: boolean;
  loading: boolean;
}) {
  return (
    <div
      aria-hidden
      className={cn(
        'grid w-full max-w-[560px] grid-cols-10 gap-[clamp(3px,1.3cqi,12px)] @xl:flex-1',
        loading && 'animate-pulse motion-reduce:animate-none',
      )}
    >
      {Array.from({ length: 10 }, (_, i) => {
        const on = filled !== null && i < filled;
        return (
          <motion.span
            key={i}
            className="relative block aspect-square"
            initial={{ opacity: 0, y: 6 }}
            animate={shown ? { opacity: 1, y: 0 } : undefined}
            transition={{ duration: DUR.panel, ease: EASE_OUT, delay: i * SLOT_STAGGER }}
          >
            <Disc className="fill-sage stroke-ink/15" />
            <Icon src={icon} className="opacity-30" />
            {on ? (
              <motion.span
                className="absolute inset-0"
                initial={{ opacity: 0, scale: 0.7 }}
                animate={shown ? { opacity: 1, scale: 1 } : undefined}
                transition={{ duration: DUR.panel, ease: EASE_OUT, delay: FILL_START + i * FILL_STAGGER }}
              >
                <Disc className="fill-signal stroke-ink" dashed />
                <Icon src={icon} />
              </motion.span>
            ) : null}
          </motion.span>
        );
      })}
    </div>
  );
}

function Disc({ className, dashed = false }: { className: string; dashed?: boolean }) {
  return (
    <svg viewBox="0 0 48 48" className="absolute inset-0 size-full overflow-visible">
      <circle
        cx="24"
        cy="24"
        r="23"
        strokeWidth={1.5}
        strokeDasharray={dashed ? '3.2 2.6' : undefined}
        vectorEffect="non-scaling-stroke"
        className={className}
      />
    </svg>
  );
}

function Icon({ src, className }: { src: string; className?: string }) {
  return (
    <img
      src={src}
      alt=""
      width={64}
      height={64}
      draggable={false}
      decoding="async"
      className={cn('absolute inset-[13%] size-[74%] select-none', className)}
    />
  );
}

/** "8 of 10" in large Deep Forest numerals, counting up as the pictograms fill. */
function BigScore({ x, metric, shown }: { x: number | null; metric: Metric | null | undefined; shown: boolean }) {
  if (x === null) {
    const text = formatMetric(metric);
    return (
      <p className="shrink-0 text-[28px] leading-tight font-extrabold tracking-[-0.02em] text-ink-3 2xl:text-[32px]">
        {text.charAt(0).toUpperCase() + text.slice(1)}
      </p>
    );
  }
  return (
    <motion.p
      initial={{ opacity: 0 }}
      animate={shown ? { opacity: 1 } : undefined}
      transition={{ duration: DUR.panel, ease: EASE_OUT, delay: FILL_START }}
      className="shrink-0 text-[44px] leading-none font-extrabold tracking-[-0.03em] whitespace-nowrap text-forest sm:text-[52px] 2xl:text-[64px]"
    >
      <CountUp
        value={x}
        run={shown}
        delay={FILL_START}
        duration={Math.max(x, 1) * FILL_STAGGER + DUR.panel}
        linear
        className="num font-semibold tracking-[-0.05em]"
      />{' '}
      of <span className="num font-semibold tracking-[-0.05em]">10</span>
    </motion.p>
  );
}

/** "Simple method: 7 of 10 · Hansen world map: 5 of 10", from the same labelled points. A line may break
 *  after a dot, never before it. */
function CompareLine({ items }: { items: Compare[] }) {
  return items.map((c, i) => (
    <Fragment key={c.name}>
      {i > 0 ? ' ' : null}
      <span className="whitespace-nowrap">
        {c.name}: <OutOfTen metric={c.metric} />
        {i < items.length - 1 ? <span className="text-ink-3"> ·</span> : null}
      </span>
    </Fragment>
  ));
}

function OutOfTen({ metric }: { metric: Metric | null | undefined }): ReactNode {
  const x = outOfTen(metric);
  if (x === null) return <span className="text-ink-3">{formatMetric(metric)}</span>;
  return (
    <>
      <span className="num font-semibold">{x}</span> of <span className="num font-semibold">10</span>
    </>
  );
}

/** The target sketch on its blob, and the sample behind both rows. */
function HeroAside({ n, loading }: { n: number | null; loading: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, VIEWPORT);
  return (
    <div ref={ref} className="flex items-center gap-6 lg:@4xl:flex-col lg:@4xl:gap-5">
      <Sketch name="target" size={220} className="size-28 lg:@4xl:size-[172px] 2xl:size-[208px]" />
      <div className="min-w-0 lg:@4xl:text-center">
        {loading ? (
          // an invisible count in the number's own type gives its exact line box (mono digits in a Manrope line
          // sit a little taller than 1em), so the caption under it stays put when the number lands (MO-09)
          <div aria-hidden className="relative text-[40px] leading-none font-semibold tracking-[-0.03em] 2xl:text-[44px]">
            <span className="num invisible">000</span>
            <Skeleton
              className={cn('absolute inset-y-[8%] left-0 w-24 rounded-lg lg:@4xl:right-0 lg:@4xl:mx-auto', BONE)}
            />
          </div>
        ) : n !== null ? (
          <motion.p
            initial={{ opacity: 0 }}
            animate={inView ? { opacity: 1 } : undefined}
            transition={{ duration: DUR.panel, ease: EASE_OUT }}
            className="text-[40px] leading-none font-semibold tracking-[-0.03em] text-forest 2xl:text-[44px]"
          >
            <CountUp value={n} run={inView} duration={0.8} format={formatInt} className="num" />
          </motion.p>
        ) : (
          <p className="text-[17px] font-semibold text-ink-3">not reported</p>
        )}
        <p className="caps mt-2.5 text-ink">Labelled points</p>
      </div>
    </div>
  );
}
