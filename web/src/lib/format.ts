// Number and date formatting (FRONTEND_BRIEF §8). English UI.
// Hectares with two decimals; below 0.1 ha in m². Percentages only next to their n.
// Dates "2 Jun 2026" in the UI (ISO only in exports).
import type { Metric } from '@/api/types';
import type { Period } from '@/lib/select';

const nf0 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const nf2 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const MINUS = '−';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const ok = (x: number | null | undefined): x is number => typeof x === 'number' && Number.isFinite(x);

/** "1,234.56 ha", or "560 m²" below 0.1 ha. */
export function formatArea(ha: number | null | undefined): string {
  if (!ok(ha)) return '—';
  if (Math.abs(ha) < 0.1) return `${nf0.format(ha * 10_000)} m²`;
  return `${nf2.format(ha)} ha`;
}

/** Hectares without the unit, two decimals: "1,234.56". */
export function formatHa(ha: number | null | undefined): string {
  return ok(ha) ? nf2.format(ha) : '—';
}

export function formatInt(n: number | null | undefined): string {
  return ok(n) ? nf0.format(n) : '—';
}

export function formatFixed(x: number | null | undefined, digits = 2): string {
  if (!ok(x)) return '—';
  const s = Math.abs(x).toFixed(digits);
  return x < 0 && Number(s) !== 0 ? MINUS + s : s;
}

/** "+0.14" / "−0.37" with a true minus sign. */
export function formatSigned(x: number | null | undefined, digits = 2): string {
  if (!ok(x)) return '—';
  const s = Math.abs(x).toFixed(digits);
  if (Number(s) === 0) return s;
  return (x < 0 ? MINUS : '+') + s;
}

/** Fraction 0–1 to "12.3%". Show the n next to it (brief §8). */
export function formatPercent(fraction: number | null | undefined, digits = 1): string {
  return ok(fraction) ? `${(fraction * 100).toFixed(digits)}%` : '—';
}

/**
 * Whole percents of a total that add up to exactly 100 (largest remainder), for shares shown side by side:
 * 16.93, 14.25, 6.71 → 45, 37, 18 rather than 45 + 38 + 18 = 101. Non-positive or non-finite values count as 0
 * and stay 0; if nothing is positive, every share is 0.
 */
export function roundShares(values: number[]): number[] {
  const v = values.map((x) => (ok(x) && x > 0 ? x : 0));
  const total = v.reduce((a, b) => a + b, 0);
  if (total <= 0) return v.map(() => 0);
  const exact = v.map((x) => (x / total) * 100);
  const out = exact.map((x) => Math.floor(x));
  let left = 100 - out.reduce((a, b) => a + b, 0);
  // the largest remainders get the missing points; ties go to the earlier value, so the result is stable
  const order = exact.map((x, i) => ({ i, rest: x - Math.floor(x) })).sort((a, b) => b.rest - a.rest || a.i - b.i);
  for (const { i } of order) {
    if (left <= 0) break;
    if (v[i] > 0) {
      out[i] += 1;
      left -= 1;
    }
  }
  return out;
}

export function formatLat(lat: number): string {
  return `${Math.abs(lat).toFixed(5)}° ${lat >= 0 ? 'N' : 'S'}`;
}
export function formatLon(lon: number): string {
  return `${Math.abs(lon).toFixed(5)}° ${lon >= 0 ? 'E' : 'W'}`;
}
/** "41.55270° N, 70.03215° E" */
export function formatLatLon(lon: number, lat: number): string {
  return `${formatLat(lat)}, ${formatLon(lon)}`;
}
/** Plain decimal pair for the clipboard: "41.552700, 70.032150" (lat, lon). */
export function coordsForCopy(lon: number, lat: number): string {
  return `${lat.toFixed(6)}, ${lon.toFixed(6)}`;
}

/** "140 m", "1.24 km" */
export function formatMeters(m: number | null | undefined): string {
  if (!ok(m)) return '—';
  return m < 1000 ? `${nf0.format(m)} m` : `${(m / 1000).toFixed(1)} km`;
}

/** The pipeline's search cap for permanent water: 32,000 m means "none found within 7.7 km". */
export const WATER_CAP_M = 32000;
export const WATER_NOTE = 'Permanent water by the JRC Global Surface Water map (water at least half of the time)';
/** "38 m", "1.1 km", or "over 7.7 km" for the search cap. */
export function formatWater(m: number | null | undefined): string {
  if (ok(m) && m >= WATER_CAP_M) return 'over 7.7 km';
  return formatMeters(m);
}

/** ISO date or datetime → "2 Jun 2026". Unknown formats are returned unchanged. */
export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?/.exec(iso);
  if (!m) return iso;
  const month = MONTHS[Number(m[2]) - 1] ?? m[2];
  return m[3] ? `${Number(m[3])} ${month} ${m[1]}` : `${month} ${m[1]}`;
}

/** "2022-07..2023-08" → "Jul 2022 – Aug 2023" */
export function formatYearWindow(w: string | null | undefined): string {
  if (!w) return '—';
  const [a, b] = w.split('..');
  if (!a || !b) return w;
  return `${formatDate(a)} – ${formatDate(b)}`;
}

export function formatPeriod(p: Period): string {
  return p.from === p.to ? String(p.from) : `${p.from}–${p.to}`;
}

/** The summers a period of loss years compares: loss years 2021–2025 → "2020→2025" (brief v1.1 §3.1). */
export function formatSummers(p: Period): string {
  return `${p.from - 1}→${p.to}`;
}

/** A share with two decimals; a tiny non-zero share keeps one significant digit (0.0004, not 0.00). */
const share = (x: number) => (x !== 0 && Math.abs(x) < 0.005 ? x.toPrecision(1) : x.toFixed(2));

/**
 * Validation metric, brief v1.1 §3.4 / §5.5. The estimate is weighted by stratum, so it is not k/n: the estimate
 * and its interval come first, the raw point counts after it, "0.49 [0.29, 0.67] (10 of 23 points)". F1 has no k.
 * "n too small" keeps the estimate only when it has an interval ("n too small: 0.49 [0.29, 0.67] (…)"); without
 * one it shows the counts alone, so an unbounded "recall 1.00" never appears. Never a bare zero.
 */
export function formatMetric(m: Metric | null | undefined, { counts = true }: { counts?: boolean } = {}): string {
  if (!m || m.status === 'not_measured') return 'not measured';
  const kn = counts && ok(m.k) && ok(m.n) ? `${m.k} of ${m.n} points` : '';
  const ci = ok(m.lo) && ok(m.hi) ? ` [${share(m.lo)}, ${share(m.hi)}]` : '';
  if (m.status === 'n_too_small') {
    if (ok(m.value) && ci) return `n too small: ${share(m.value)}${ci}${kn ? ` (${kn})` : ''}`;
    return kn ? `n too small (${kn})` : 'n too small';
  }
  if (!ok(m.value)) return 'not measured';
  return `${share(m.value)}${ci}${kn ? ` (${kn})` : ''}`;
}
