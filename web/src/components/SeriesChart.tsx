// NDVI and NBR by year, 2018–2025 (brief §3.2 item 5), drawn with uPlot.
// - One y axis, fixed at −0.2…1.0 for every patch, so patches compare by eye.
// - Integer year ticks. A null value (too few clear summer scenes) or a missing year is a gap.
// - NDVI: solid Ivory line with filled points. NBR: dashed Satellite Gray line with hollow points.
//   Line style and point shape carry identity too, not colour alone.
// - The loss window (summer before the break year → summer of the break year, i.e. the patch's
//   year_window) is a translucent Signal Lime band painted in a uPlot hook under the lines.
// - A value beyond the fixed axis is drawn as a small triangle on its edge; the tooltip gives the value.
// One uPlot instance per mounted chart: new data goes through setData, a new width through setSize.
import { useEffect, useMemo, useRef } from 'react';
import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import type { SeriesPoint } from '@/api/types';
import { EmptyState } from '@/components/States';
import { BRAND } from '@/lib/colors';
import { formatFixed, formatInt } from '@/lib/format';

const Y_MIN = -0.2;
const Y_MAX = 1.0;
const Y_SPLITS: readonly number[] = [-0.2, 0, 0.5, 1];
const FIRST_YEAR = 2018;
const LAST_YEAR = 2025;
const HEIGHT = 150;
const FONT = '11px "IBM Plex Mono", ui-monospace, monospace';
const GRID = 'rgba(242, 243, 238, 0.08)';
const BAND_FILL = 'rgba(200, 243, 106, 0.14)';
const BAND_EDGE = 'rgba(200, 243, 106, 0.42)';
const CURSOR_LINE = '1px solid rgba(242, 243, 238, 0.32)';
const TIP_CLASS =
  'pointer-events-none absolute top-1 left-0 z-10 min-w-[8.5rem] rounded-md border bg-raised px-2 py-1.5 text-[11px] leading-4 text-ivory shadow-lg shadow-black/40';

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
const offScale = (v: number | null): boolean => v !== null && (v < Y_MIN || v > Y_MAX);
const clampY = (v: number | null): number | null => (v === null ? null : Math.min(Y_MAX, Math.max(Y_MIN, v)));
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
  // Drawn values are clamped to the axis; the raw ones stay in PreparedSeries for the tooltip.
  return [d.years, d.ndvi.map(clampY), d.nbr.map(clampY)];
}

export function SeriesChart({
  series,
  breakYear,
}: {
  series: readonly SeriesPoint[] | null | undefined;
  /** highlighted with the loss window band; null = no band */
  breakYear: number | null;
}) {
  const data = useMemo(() => prepareSeries(series), [series]);
  const hasValues = data.ndvi.some((v) => v !== null) || data.nbr.some((v) => v !== null);
  const band = breakYear !== null && Number.isFinite(breakYear) ? breakYear : null;

  if (!series?.length) {
    return <EmptyState title="No yearly series" reason="The run sent no NDVI or NBR values for this patch." />;
  }
  if (!hasValues) {
    return <EmptyState title="No yearly values" reason="Every summer had too few clear scenes at this patch." />;
  }
  return (
    <div>
      <Legend band={band !== null} />
      <Plot data={data} breakYear={band} />
      <SrTable data={data} breakYear={band} />
    </div>
  );
}

function Legend({ band }: { band: boolean }) {
  return (
    <div className="mb-1.5 flex items-center gap-4 text-xs leading-4 text-ivory" aria-hidden>
      <span className="flex items-center gap-1.5">
        <svg width="22" height="10" viewBox="0 0 22 10">
          <line x1="1" y1="5" x2="21" y2="5" stroke={BRAND.ivory} strokeWidth="2" />
          <circle cx="11" cy="5" r="3.25" fill={BRAND.ivory} />
        </svg>
        NDVI
      </span>
      <span className="flex items-center gap-1.5">
        <svg width="22" height="10" viewBox="0 0 22 10">
          <line x1="1" y1="5" x2="21" y2="5" stroke={BRAND.satellite} strokeWidth="2" strokeDasharray="5 4" />
          <circle cx="11" cy="5" r="3" fill={BRAND.panel} stroke={BRAND.satellite} strokeWidth="1.75" />
        </svg>
        NBR
      </span>
      {band ? (
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-3.5 rounded-[2px] border border-signal/50 bg-signal/15" />
          Loss window
        </span>
      ) : null}
    </div>
  );
}

/** The numbers behind the canvas, for screen readers. */
function SrTable({ data, breakYear }: { data: PreparedSeries; breakYear: number | null }) {
  return (
    <table className="sr-only">
      <caption>
        NDVI and NBR by year{breakYear !== null ? `, loss window ${breakYear - 1} to ${breakYear}` : ''}
      </caption>
      <thead>
        <tr>
          <th scope="col">Year</th>
          <th scope="col">NDVI</th>
          <th scope="col">NBR</th>
          <th scope="col">Clear scenes</th>
        </tr>
      </thead>
      <tbody>
        {data.years.map((y, i) => (
          <tr key={y}>
            <th scope="row">{y}</th>
            <td>{fmtValue(data.ndvi[i])}</td>
            <td>{fmtValue(data.nbr[i])}</td>
            <td>{data.nObs[i] === null ? '—' : formatInt(data.nObs[i])}</td>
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
  const live = useRef<Live>({ data, breakYear, tipIdx: null });

  // New patch: reuse the instance. Declared before the create effect, so the first
  // instance is built from the current props.
  useEffect(() => {
    live.current = { data, breakYear, tipIdx: null };
    plotRef.current?.setData(aligned(data));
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
    };
  }, []);

  return <div ref={boxRef} className="relative w-full" style={{ height: HEIGHT }} aria-hidden />;
}

function makeOptions(width: number, live: { current: Live }, tip: HTMLDivElement): uPlot.Options {
  // Regular points only where the value is on the axis; off-axis values get a triangle (draw hook).
  const pointsOn = (si: number) => (): number[] => {
    const raw = si === S_NDVI ? live.current.data.ndvi : live.current.data.nbr;
    const idx: number[] = [];
    raw.forEach((v, i) => {
      if (v !== null && !offScale(v)) idx.push(i);
    });
    return idx;
  };

  return {
    width,
    height: HEIGHT,
    padding: [10, 8, 0, 0],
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
        size: 10,
        width: 2,
        stroke: (_u, si) => (si === S_NDVI ? BRAND.ivory : BRAND.satellite),
        fill: (_u, si) => (si === S_NDVI ? BRAND.ivory : BRAND.panel),
      },
    },
    scales: {
      x: {
        time: false,
        range: (_u, min, max) => [Math.min(min, FIRST_YEAR) - 0.5, Math.max(max, LAST_YEAR) + 0.5],
      },
      y: { auto: false, range: [Y_MIN, Y_MAX] },
    },
    axes: [
      {
        stroke: BRAND.satellite,
        font: FONT,
        size: 22,
        gap: 5,
        grid: { show: true, stroke: GRID, width: 1 },
        ticks: { show: false },
        splits: (_u, _axis, min, max) => {
          const out: number[] = [];
          for (let y = Math.ceil(min); y <= Math.floor(max); y++) out.push(y);
          return out;
        },
        // every year when there is room for "2018", every other year otherwise
        values: (u, splits) => {
          const perYear = (u.width - 46) / Math.max(1, splits.length);
          const step = perYear < 31 ? 2 : 1;
          return splits.map((v) => (v % step === 0 ? String(v) : null));
        },
      },
      {
        stroke: BRAND.satellite,
        font: FONT,
        size: 38,
        gap: 6,
        grid: { show: true, stroke: GRID, width: 1 },
        ticks: { show: false },
        splits: () => [...Y_SPLITS],
        values: (_u, splits) => splits.map((v) => formatFixed(v, 1)),
      },
    ],
    series: [
      {},
      {
        label: 'NDVI',
        stroke: BRAND.ivory,
        width: 2,
        spanGaps: false,
        points: { show: true, size: 7, width: 1, stroke: BRAND.ivory, fill: BRAND.ivory, filter: pointsOn(S_NDVI) },
      },
      {
        label: 'NBR',
        stroke: BRAND.satellite,
        width: 2,
        dash: [5, 4],
        spanGaps: false,
        points: {
          show: true,
          size: 7,
          width: 1.75,
          stroke: BRAND.satellite,
          fill: BRAND.panel,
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

/** Translucent Signal Lime band from the summer before the break year to the break year. */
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
  ctx.fillStyle = BAND_EDGE;
  ctx.fillRect(Math.round(a), top, px, height);
  ctx.fillRect(Math.round(b) - px, top, px, height);
  ctx.restore();
}

/** A small triangle on the axis edge for a value the fixed axis cannot show (e.g. NBR after a fire). */
function drawOffScale(u: uPlot, d: PreparedSeries) {
  const ctx = u.ctx;
  const r = 4 * uPlot.pxRatio;
  const mark = (raw: (number | null)[], color: string) => {
    raw.forEach((v, i) => {
      if (v === null || !offScale(v)) return;
      const below = v < Y_MIN;
      const x = u.valToPos(d.years[i], 'x', true);
      const y = u.valToPos(below ? Y_MIN : Y_MAX, 'y', true);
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
  mark(d.nbr, BRAND.satellite);
  mark(d.ndvi, BRAND.ivory);
  ctx.restore();
}

function el(tag: string, className: string, text?: string): HTMLElement {
  const e = document.createElement(tag);
  e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

function renderTip(tip: HTMLElement, live: Live, i: number) {
  const { data, breakYear } = live;
  const year = data.years[i];
  const ndvi = data.ndvi[i];
  const nbr = data.nbr[i];

  const head = el('div', 'mb-1 flex items-baseline justify-between gap-3');
  head.append(el('span', 'num font-semibold text-ivory', String(year)));
  if (year === breakYear) head.append(el('span', 'font-semibold text-signal', 'Loss year'));

  const grid = el('div', 'grid grid-cols-[auto_auto] items-baseline gap-x-3 gap-y-px');
  const row = (label: string, value: string) =>
    grid.append(el('span', 'text-satellite', label), el('span', 'num text-right text-ivory', value));
  row('NDVI', fmtValue(ndvi));
  row('NBR', fmtValue(nbr));
  row('Clear scenes', data.nObs[i] === null ? '—' : formatInt(data.nObs[i]));

  const notes: HTMLElement[] = [];
  if (ndvi === null || nbr === null) notes.push(el('p', 'mt-1 text-satellite', 'Too few clear scenes'));
  if (offScale(ndvi) || offScale(nbr)) notes.push(el('p', 'mt-1 text-satellite', 'Beyond the axis'));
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
  const tx = x + 12 + w <= plotWidth ? x + 12 : Math.max(0, x - 12 - w);
  tip.style.transform = `translateX(${Math.round(tx)}px)`;
}
