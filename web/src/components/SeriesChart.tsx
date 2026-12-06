// Greenness (NDVI) and burn index (NBR) by year, 2018–2025 (brief v1.1 §3.2 item 5, SPEC v2 §4 E), drawn with
// uPlot on the card's paper surface.
// - NDVI on the left axis, always −0.2…1.0; NBR on the right axis, always −0.6…1.0 (the brief asks for both
//   fixed ranges, so every site compares by eye). The ticks of both axes sit on the same five grid lines
//   (NDVI every 0.3, NBR every 0.4), so there is one recessive hairline grid, horizontal only: the year points
//   and the crosshair mark the years. Axis text is text-caption Plex Mono in ink-3; the legend says which axis is which.
// - Integer year ticks, every other year when "2018" has no room. A null value (too few clear summer scenes) or a
//   missing year is a gap.
// - NDVI: solid Deep Forest line, 2 px, filled points. NBR: dashed fire-colour line, 1.5 px, hollow points (colours
//   from lib/colors). Line style and point shape carry identity too, not colour alone.
// - The loss window (summer before the break year → summer of the break year, i.e. the site's year_window) is a
//   light Signal Lime tint between faint dashed ink edges, painted in a uPlot hook under the lines.
// - A value beyond its fixed axis is drawn as a small triangle on the edge; the tooltip gives the value ("Off the scale").
// - Fixed height, so nothing below moves when the lazy chunk mounts: legend (two 16 px lines, wrapped or not) + 8 +
//   plot 140 = 184 px, the card's slot and skeleton (PatchCard `min-h-[184px]`).
// - Motion: one 180 ms fade on first mount (none under reduced motion); the tooltip and crosshair follow the cursor
//   instantly. Prev/Next keeps the instance and swaps the data.
// One uPlot instance per mounted chart: new data goes through setData, a new width through setSize. Memoised: the
// card re-renders often and the series reference only changes with the site.
import { memo, useEffect, useMemo, useRef } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import type { SeriesPoint } from '@/api/types';
import { EmptyState } from '@/components/States';
import { BRAND, CAUSES } from '@/lib/colors';
import { formatFixed, formatInt } from '@/lib/format';
import { DUR, EASE_OUT } from '@/lib/motion';

interface AxisRange {
  scale: 'ndvi' | 'nbr';
  min: number;
  max: number;
  splits: readonly number[];
}
const NDVI_AXIS: AxisRange = { scale: 'ndvi', min: -0.2, max: 1.0, splits: [-0.2, 0.1, 0.4, 0.7, 1.0] };
const NBR_AXIS: AxisRange = { scale: 'nbr', min: -0.6, max: 1.0, splits: [-0.6, -0.2, 0.2, 0.6, 1.0] };
const FIRST_YEAR = 2018;
const LAST_YEAR = 2025;
/** plot only; the legend above takes 36 + 8 px (see the header) */
const HEIGHT = 140;
/** y-axis width: "−0.6" in 12 px Plex Mono is 29 px, plus the 6 px gap */
const Y_AXIS = 38;
/** text-caption in Plex Mono (the `num` look), for the canvas axis labels */
const FONT = '500 12px "IBM Plex Mono", ui-monospace, monospace';

/**
 * Series colours on the card surface #FAFAF6: Deep Forest 10:1, fire 3.6:1 (≥ 3:1 for graphics); far apart in
 * lightness, so they stay apart under every colour-vision deficiency, and the dash and the point shape back them up.
 */
const NDVI_COLOR = BRAND.deepForest;
const NBR_COLOR = CAUSES.fire.color;
/** Literal palette for canvas paint (twins of the index.css tokens surface, ink-3, line, accent). */
const PAPER = BRAND.paper;
const INK_3 = BRAND.ink3;
const GRID = 'rgba(11, 13, 12, 0.07)';
const BAND_FILL = 'rgba(200, 243, 106, 0.35)';
const BAND_EDGE = 'rgba(11, 13, 12, 0.3)';
const CURSOR_LINE = '1px solid rgba(11, 13, 12, 0.28)';
const TIP_CLASS =
  'pointer-events-none absolute top-1 left-0 z-10 min-w-36 rounded-md elev-2 px-2.5 py-2 text-caption text-ink';

/** uPlot series index → line. */
const S_NDVI = 1;
const S_NBR = 2;

export interface PreparedSeries {
  /** every year from 2018 (or earlier data) to 2025 (or later data), one step at a time */
  years: number[];
  ndvi: (number | null)[];
  nbr: (number | null)[];
  nObs: (number | null)[];
}

const finite = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const offScale = (v: number | null, a: AxisRange): boolean => v !== null && (v < a.min || v > a.max);
const clampTo = (v: number | null, a: AxisRange): number | null => (v === null ? null : Math.min(a.max, Math.max(a.min, v)));
const fmtValue = (v: number | null): string => (v === null ? '—' : formatFixed(v, 2));

/** Puts the points on a continuous year axis; missing years become nulls (gaps). */
export function prepareSeries(series: readonly SeriesPoint[] | null | undefined): PreparedSeries {
  const byYear = new Map<number, SeriesPoint>();
  for (const p of series ?? []) {
    const y = finite(p?.year);
    if (y !== null && y >= 1980 && y <= 2100) byYear.set(Math.round(y), p);
  }
  let from = FIRST_YEAR;
  let to = LAST_YEAR;
  for (const y of byYear.keys()) {
    if (y < from) from = y;
    if (y > to) to = y;
  }
  const out: PreparedSeries = { years: [], ndvi: [], nbr: [], nObs: [] };
  for (let y = from; y <= to; y++) {
    const p = byYear.get(y);
    out.years.push(y);
    out.ndvi.push(finite(p?.ndvi));
    out.nbr.push(finite(p?.nbr));
    out.nObs.push(p ? finite(p.n_obs) : null);
  }
  return out;
}

function aligned(d: PreparedSeries): uPlot.AlignedData {
  // Drawn values are clamped to their axis; the raw ones stay in PreparedSeries for the tooltip.
  return [d.years, d.ndvi.map((v) => clampTo(v, NDVI_AXIS)), d.nbr.map((v) => clampTo(v, NBR_AXIS))];
}

export const SeriesChart = memo(function SeriesChart({
  series,
  breakYear,
}: {
  series: readonly SeriesPoint[] | null | undefined;
  /** highlighted with the loss window band; null = no band */
  breakYear: number | null;
}) {
  const reduce = useReducedMotion();
  const data = useMemo(() => prepareSeries(series), [series]);
  const hasValues = data.ndvi.some((v) => v !== null) || data.nbr.some((v) => v !== null);
  const band = breakYear !== null && Number.isFinite(breakYear) ? breakYear : null;

  if (!series?.length) {
    return <EmptyState sketch="spectral" title="No yearly values" reason="This run has no greenness values for this site." />;
  }
  if (!hasValues) {
    return <EmptyState sketch="snow" title="No yearly values" reason="Every summer had too few clear scenes at this site." />;
  }
  return (
    <motion.div
      initial={reduce ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: DUR.panel, ease: EASE_OUT }}
    >
      <Legend band={band !== null} />
      <Plot data={data} breakYear={band} />
      <SrTable data={data} breakYear={band} />
    </motion.div>
  );
});

/** The marks as drawn on the canvas: a dot on a solid line, a ring on a dashed line, the tinted window. */
function Mark({ kind }: { kind: 'ndvi' | 'nbr' | 'band' }) {
  if (kind === 'band') {
    return (
      <svg width="12" height="14" viewBox="0 0 12 14" className="shrink-0" aria-hidden>
        <rect x="0" y="0" width="12" height="14" fill={BAND_FILL} />
        <path d="M0.5 0V14M11.5 0V14" stroke={BAND_EDGE} strokeWidth="1" strokeDasharray="2 2" />
      </svg>
    );
  }
  // 26 px wide, so two dashes show on each side of the ring and the solid line reads as solid through its dot
  const ndvi = kind === 'ndvi';
  return (
    <svg width="26" height="10" viewBox="0 0 26 10" className="shrink-0" aria-hidden>
      <line
        x1="1"
        y1="5"
        x2="25"
        y2="5"
        stroke={ndvi ? NDVI_COLOR : NBR_COLOR}
        strokeWidth={ndvi ? 2 : 1.5}
        strokeDasharray={ndvi ? undefined : '3 2'}
      />
      {ndvi ? (
        <circle cx="13" cy="5" r="3" fill={NDVI_COLOR} />
      ) : (
        <circle cx="13" cy="5" r="2.75" fill={PAPER} stroke={NBR_COLOR} strokeWidth="1.5" />
      )}
    </svg>
  );
}

/**
 * Always two 16 px lines tall (h-9 = 16 + 4 + 16): at the card's width the keys wrap, and a fixed box keeps the
 * plot (and everything below the chart) at the same place whether they wrap or not.
 */
function Legend({ band }: { band: boolean }) {
  const item = 'flex h-4 shrink-0 items-center gap-1.5 whitespace-nowrap';
  return (
    <div className="mb-2 flex h-9 min-w-0 flex-wrap content-start items-center gap-x-4 gap-y-1 text-caption text-ink" aria-hidden>
      <span className={item}>
        <Mark kind="ndvi" />
        <span>
          <span className="font-semibold">Greenness, NDVI</span> <span className="text-ink-3">(left)</span>
        </span>
      </span>
      <span className={item}>
        <Mark kind="nbr" />
        <span>
          <span className="font-semibold">Burn index, NBR</span> <span className="text-ink-3">(right)</span>
        </span>
      </span>
      {band ? (
        <span className={item}>
          <Mark kind="band" />
          <span className="font-semibold">Loss window</span>
        </span>
      ) : null}
    </div>
  );
}

/** The numbers behind the canvas, for screen readers. */
function SrTable({ data, breakYear }: { data: PreparedSeries; breakYear: number | null }) {
  const counted = data.nObs.some((n) => n !== null);
  return (
    <table className="sr-only">
      <caption>
        Greenness (NDVI) and burn index (NBR) by year{breakYear !== null ? `, loss window ${breakYear - 1} to ${breakYear}` : ''}
      </caption>
      <thead>
        <tr>
          <th scope="col">Year</th>
          <th scope="col">NDVI</th>
          <th scope="col">NBR</th>
          {counted ? <th scope="col">Clear scenes</th> : null}
        </tr>
      </thead>
      <tbody>
        {data.years.map((y, i) => (
          <tr key={y}>
            <th scope="row">{y}</th>
            <td>{fmtValue(data.ndvi[i])}</td>
            <td>{fmtValue(data.nbr[i])}</td>
            {counted ? <td>{data.nObs[i] === null ? '—' : formatInt(data.nObs[i])}</td> : null}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

interface Live {
  data: PreparedSeries;
  breakYear: number | null;
  /** index the tooltip shows; null = hidden */
  tipIdx: number | null;
}

function Plot({ data, breakYear }: { data: PreparedSeries; breakYear: number | null }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const plotRef = useRef<uPlot | null>(null);
  const tipRef = useRef<HTMLDivElement | null>(null);
  const live = useRef<Live>({ data, breakYear, tipIdx: null });

  // New site (Prev/Next): reuse the instance. Declared before the create effect, so the first
  // instance is built from the current props.
  useEffect(() => {
    live.current = { data, breakYear, tipIdx: null };
    const u = plotRef.current;
    if (!u) return;
    u.setData(aligned(data));
    // a tooltip left open under a still cursor shows the new site's values, not the old ones
    if (tipRef.current) moveTip(u, tipRef.current, live.current);
  }, [data, breakYear]);

  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const tip = document.createElement('div');
    tip.className = TIP_CLASS;
    tip.style.display = 'none';

    const u = new uPlot(makeOptions(Math.round(box.clientWidth) || 300, live, tip), aligned(live.current.data), box);
    u.over.appendChild(tip);
    const cursorLine = u.root.querySelector<HTMLElement>('.u-cursor-x');
    if (cursorLine) cursorLine.style.borderRight = CURSOR_LINE; // inline beats uPlot's dashed default
    plotRef.current = u;
    tipRef.current = tip;

    // Width follows the card; hidden screens report 0 and are skipped.
    let width = u.width;
    let raf = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const w = Math.round(box.clientWidth);
        if (w > 0 && w !== width) {
          width = w;
          u.setSize({ width: w, height: HEIGHT });
        }
      });
    });
    ro.observe(box);

    // Axis labels are canvas text: measure and draw again once IBM Plex Mono is surely loaded.
    let alive = true;
    document.fonts?.load(FONT).then(
      () => {
        if (alive) u.redraw(false, true);
      },
      () => {},
    );

    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      ro.disconnect();
      u.destroy();
      plotRef.current = null;
      tipRef.current = null;
    };
  }, []);

  return <div ref={boxRef} className="relative w-full" style={{ height: HEIGHT }} aria-hidden />;
}

function makeOptions(width: number, live: { current: Live }, tip: HTMLDivElement): uPlot.Options {
  // Regular points only where the value is on its axis; off-axis values get a triangle (draw hook).
  const pointsOn = (si: number) => (): number[] => {
    const raw = si === S_NDVI ? live.current.data.ndvi : live.current.data.nbr;
    const axis = si === S_NDVI ? NDVI_AXIS : NBR_AXIS;
    const idx: number[] = [];
    raw.forEach((v, i) => {
      if (v !== null && !offScale(v, axis)) idx.push(i);
    });
    return idx;
  };
  const yAxis = (a: AxisRange, side: 1 | 3, grid: boolean): uPlot.Axis => ({
    scale: a.scale,
    side,
    stroke: INK_3,
    font: FONT,
    size: Y_AXIS,
    gap: 6,
    grid: { show: grid, stroke: GRID, width: 1 },
    ticks: { show: false },
    splits: () => [...a.splits],
    values: (_u, splits) => splits.map((v) => formatFixed(v, 1)),
  });

  return {
    width,
    height: HEIGHT,
    padding: [10, 0, 0, 0],
    legend: { show: false },
    select: { show: false, left: 0, top: 0, width: 0, height: 0 },
    cursor: {
      x: true,
      y: false,
      drag: { x: false, y: false, setScale: false }, // no zoom: the axes stay fixed
      focus: { prox: -1 },
      // the crosshair snaps to the nearest year
      move: (u, left, top) => {
        if (left < 0) return [left, top];
        const x = u.data[0][u.posToIdx(left)];
        return typeof x === 'number' ? [Math.round(u.valToPos(x, 'x')), top] : [left, top];
      },
      points: {
        size: 11,
        width: 2,
        // NDVI: a filled dot in a paper ring; NBR: a hollow ring, as on the lines
        stroke: (_u, si) => (si === S_NDVI ? PAPER : NBR_COLOR),
        fill: (_u, si) => (si === S_NDVI ? NDVI_COLOR : PAPER),
      },
    },
    scales: {
      x: {
        time: false,
        range: (_u, min, max) => [Math.min(min, FIRST_YEAR) - 0.5, Math.max(max, LAST_YEAR) + 0.5],
      },
      ndvi: { auto: false, range: [NDVI_AXIS.min, NDVI_AXIS.max] },
      nbr: { auto: false, range: [NBR_AXIS.min, NBR_AXIS.max] },
    },
    axes: [
      {
        stroke: INK_3,
        font: FONT,
        size: 22,
        gap: 5,
        // no vertical grid: the points and the crosshair already mark the years
        grid: { show: false },
        ticks: { show: false },
        splits: (_u, _axis, min, max) => {
          const out: number[] = [];
          for (let y = Math.ceil(min); y <= Math.floor(max); y++) out.push(y);
          return out;
        },
        // every year when "2018" (29 px) has room with a gap, every other year otherwise
        values: (u, splits) => {
          const perYear = (u.width - 2 * Y_AXIS) / Math.max(1, splits.length); // minus both y axes
          const step = perYear < 36 ? 2 : 1;
          return splits.map((v) => (v % step === 0 ? String(v) : null));
        },
      },
      // the two y axes share grid lines (see the header), so only the left one draws them
      yAxis(NDVI_AXIS, 3, true),
      yAxis(NBR_AXIS, 1, false),
    ],
    series: [
      {},
      {
        label: 'NDVI',
        scale: NDVI_AXIS.scale,
        stroke: NDVI_COLOR,
        width: 2,
        spanGaps: false,
        // a filled dot with a 2 px paper ring, so it stays legible where the lines cross
        points: { show: true, size: 9, width: 2, stroke: PAPER, fill: NDVI_COLOR, filter: pointsOn(S_NDVI) },
      },
      {
        label: 'NBR',
        scale: NBR_AXIS.scale,
        stroke: NBR_COLOR,
        width: 1.5,
        dash: [5, 4],
        spanGaps: false,
        points: {
          show: true,
          size: 8,
          width: 1.5,
          stroke: NBR_COLOR,
          fill: PAPER,
          dash: [],
          filter: pointsOn(S_NBR),
        },
      },
    ],
    hooks: {
      drawClear: [(u) => drawLossWindow(u, live.current.breakYear)],
      draw: [(u) => drawOffScale(u, live.current.data)],
      setCursor: [(u) => moveTip(u, tip, live.current)],
    },
  };
}

/** Light Signal Lime tint between faint dashed ink edges, from the summer before the break year to the break year. */
function drawLossWindow(u: uPlot, breakYear: number | null) {
  if (breakYear === null) return;
  const { left, top, width, height } = u.bbox; // canvas pixels
  const a = Math.max(left, u.valToPos(breakYear - 1, 'x', true));
  const b = Math.min(left + width, u.valToPos(breakYear, 'x', true));
  if (!(b - a >= 1)) return;
  const px = Math.max(1, Math.round(uPlot.pxRatio));
  const ctx = u.ctx;
  ctx.save();
  ctx.fillStyle = BAND_FILL;
  ctx.fillRect(a, top, b - a, height);
  ctx.strokeStyle = BAND_EDGE;
  ctx.lineWidth = px;
  ctx.setLineDash([3 * px, 3 * px]);
  ctx.beginPath();
  for (const x of [Math.round(a) + px / 2, Math.round(b) - px / 2]) {
    ctx.moveTo(x, top);
    ctx.lineTo(x, top + height);
  }
  ctx.stroke();
  ctx.restore();
}

/** A small triangle on the plot edge for a value its fixed axis cannot show (e.g. NBR after a hot fire). */
function drawOffScale(u: uPlot, d: PreparedSeries) {
  const ctx = u.ctx;
  const r = 4 * uPlot.pxRatio;
  const mark = (raw: (number | null)[], axis: AxisRange, color: string) => {
    raw.forEach((v, i) => {
      if (v === null || !offScale(v, axis)) return;
      const below = v < axis.min;
      const x = u.valToPos(d.years[i], 'x', true);
      const y = u.valToPos(below ? axis.min : axis.max, axis.scale, true);
      const base = below ? y - 1.7 * r : y + 1.7 * r;
      ctx.beginPath();
      ctx.moveTo(x - r, base);
      ctx.lineTo(x + r, base);
      ctx.lineTo(x, y);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
    });
  };
  ctx.save();
  mark(d.nbr, NBR_AXIS, NBR_COLOR);
  mark(d.ndvi, NDVI_AXIS, NDVI_COLOR);
  ctx.restore();
}

function el(tag: string, className: string, text?: string): HTMLElement {
  const e = document.createElement(tag);
  e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** The series' mark in the tooltip: a filled dot for NDVI, a ring for NBR; an empty slot keeps rows aligned. */
function key(kind: 'ndvi' | 'nbr' | 'none'): HTMLElement {
  const k = el('span', 'inline-block size-2 shrink-0 rounded-full');
  if (kind === 'ndvi') k.style.backgroundColor = NDVI_COLOR;
  if (kind === 'nbr') k.style.boxShadow = `inset 0 0 0 1.5px ${NBR_COLOR}`;
  return k;
}

function renderTip(tip: HTMLElement, live: Live, i: number) {
  const { data, breakYear } = live;
  const year = data.years[i];
  const ndvi = data.ndvi[i];
  const nbr = data.nbr[i];

  const head = el('div', 'mb-1 flex items-center justify-between gap-3');
  head.append(el('span', 'num font-semibold text-ink', String(year)));
  if (year === breakYear) {
    head.append(el('span', 'rounded-sm bg-accent px-1.5 font-semibold whitespace-nowrap text-ink', 'Loss year'));
  }

  const grid = el('div', 'grid grid-cols-[auto_auto] items-baseline gap-x-4');
  const row = (k: HTMLElement, label: string, value: string) => {
    const l = el('span', 'flex items-center gap-1.5 whitespace-nowrap text-ink-3');
    l.append(k, label);
    grid.append(l, el('span', 'num text-right text-ink', value));
  };
  row(key('ndvi'), 'NDVI', fmtValue(ndvi));
  row(key('nbr'), 'NBR', fmtValue(nbr));
  // only when the run counted them (the real API sends n_obs: null today): a row of dashes says nothing
  if (data.nObs[i] !== null) row(key('none'), 'Clear scenes', formatInt(data.nObs[i]));

  const notes: HTMLElement[] = [];
  if (ndvi === null || nbr === null) notes.push(el('p', 'mt-1 whitespace-nowrap text-ink-3', 'Too few clear scenes'));
  if (offScale(ndvi, NDVI_AXIS) || offScale(nbr, NBR_AXIS)) {
    notes.push(el('p', 'mt-1 whitespace-nowrap text-ink-3', 'Off the scale'));
  }
  tip.replaceChildren(head, grid, ...notes);
}

function moveTip(u: uPlot, tip: HTMLDivElement, live: Live) {
  const i = u.cursor.idx;
  if (i == null || (u.cursor.left ?? -1) < 0 || i >= live.data.years.length) {
    tip.style.display = 'none';
    live.tipIdx = null;
    return;
  }
  if (live.tipIdx !== i) {
    renderTip(tip, live, i);
    live.tipIdx = i;
  }
  tip.style.display = 'block';
  const x = u.valToPos(live.data.years[i], 'x');
  const w = tip.offsetWidth;
  const plotWidth = u.over.clientWidth;
  // Beside the hovered year, never over it: inside the plot if it fits, else reaching over an axis's labels.
  const gutterL = u.over.offsetLeft;
  const gutterR = Math.max(0, u.width - gutterL - plotWidth);
  const right = x + 12;
  const left = x - 12 - w;
  const tx =
    right + w <= plotWidth
      ? right
      : left >= 0
        ? left
        : right + w <= plotWidth + gutterR
          ? right
          : left >= -gutterL
            ? left
            : Math.max(-gutterL, plotWidth + gutterR - w);
  tip.style.transform = `translateX(${Math.round(tx)}px)`;
}
