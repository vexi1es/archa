// Dot-and-whisker strip on a fixed 0–1 scale: the value as a dot, its interval [lo, hi] as a line.
// It is a visual twin of the formatMetric() text right above it, so it is aria-hidden and the text
// stays the source of truth. A metric that is not measured or has n too small draws nothing,
// never a dot at 0. Stacked in a table column, the strips read as one small forest plot.
import type { Metric } from '@/api/types';
import { cn } from '@/lib/utils';
import { finite, isMeasured } from './metric';

const H = 14;
const MID = H / 2;
const TICKS = [0, 0.25, 0.5, 0.75, 1] as const;
const AXIS = [
  { t: 0, label: '0' },
  { t: 0.5, label: '0.5' },
  { t: 1, label: '1' },
] as const;

/** 0–1 → SVG percentage of the strip width (clamped, so float noise never leaves the scale). */
const at = (x: number) => `${(Math.min(1, Math.max(0, x)) * 100).toFixed(3)}%`;

export function MetricStrip({
  metric,
  emphasis = false,
  className,
}: {
  metric: Metric | null | undefined;
  /** our method: a Signal Lime dot ringed in ink on an ink whisker; the comparison methods stay grey */
  emphasis?: boolean;
  className?: string;
}) {
  const m = isMeasured(metric) ? metric : null;
  const lo = m && finite(m.lo) ? m.lo : null;
  const hi = m && finite(m.hi) ? m.hi : null;

  return (
    // px-1.5 leaves room for a dot sitting on 0 or 1; the SVG draws into it (overflow visible)
    <div aria-hidden className={cn('px-1.5', className)}>
      <svg width="100%" height={H} focusable="false" className="block overflow-visible">
        {m ? (
          <>
            <line x1="0%" x2="100%" y1={MID} y2={MID} strokeWidth={1} shapeRendering="crispEdges" className="stroke-ink/10" />
            {TICKS.map((t) => (
              <line
                key={t}
                x1={at(t)}
                x2={at(t)}
                y1={MID - 3}
                y2={MID + 3}
                strokeWidth={1}
                shapeRendering="crispEdges"
                className="stroke-ink/20"
              />
            ))}
            {lo !== null && hi !== null ? (
              <line
                x1={at(lo)}
                x2={at(hi)}
                y1={MID}
                y2={MID}
                strokeWidth={emphasis ? 2.5 : 2}
                strokeLinecap="round"
                className={emphasis ? 'stroke-ink/70' : 'stroke-satellite/55'}
              />
            ) : null}
            {emphasis ? (
              <circle cx={at(m.value)} cy={MID} r={5.5} strokeWidth={1.5} className="fill-signal stroke-ink" />
            ) : (
              // the ring in the page colour keeps the dot legible where it crosses the whisker
              <circle cx={at(m.value)} cy={MID} r={5} strokeWidth={2} className="fill-satellite stroke-background" />
            )}
          </>
        ) : null}
      </svg>
    </div>
  );
}

/** The key to the strips: Archa's lime dot and the grey of the comparison methods. */
export function StripKey({ ours, className }: { ours: boolean; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        'inline-block size-2.5 shrink-0 rounded-full',
        ours ? 'bg-signal ring-[1.5px] ring-ink' : 'bg-satellite',
        className,
      )}
    />
  );
}

/** The one axis under a column of strips: 0, 0.5, 1 on the same frame as MetricStrip. */
export function StripAxis({ className }: { className?: string }) {
  return (
    <div aria-hidden className={cn('px-1.5', className)}>
      <div className="relative h-4">
        {AXIS.map((a) => (
          <span
            key={a.t}
            className="num absolute top-0 -translate-x-1/2 text-[11px] leading-4 text-ink-3"
            style={{ left: `${a.t * 100}%` }}
          >
            {a.label}
          </span>
        ))}
      </div>
    </div>
  );
}
