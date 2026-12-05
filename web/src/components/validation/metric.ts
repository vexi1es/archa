// Helpers for the Validation screen. A metric that is not measured never turns into a 0:
// it reads "not measured" / "n too small" (formatMetric) and draws no mark.
import type { Metric } from '@/api/types';

export function finite(x: unknown): x is number {
  return typeof x === 'number' && Number.isFinite(x);
}

/** Measured, with a usable value. */
export function isMeasured(m: Metric | null | undefined): m is Metric & { value: number } {
  return !!m && m.status === 'measured' && finite(m.value);
}

/** Defensive read of an array field from the run files: never undefined, no null rows. */
export function asList<T>(x: T[] | null | undefined): T[] {
  return Array.isArray(x) ? x.filter((row) => row !== null && row !== undefined) : [];
}

/** `plain` is the deck's word for each method (the "X of 10" sentences); `detail` names it technically. */
const VERSIONS: Record<string, { plain: string; detail: string; rank: number }> = {
  baseline: { plain: 'Simple method', detail: 'NDVI drop only (task baseline)', rank: 0 },
  v2: { plain: 'Woody land, one summer', detail: 'v2, rejected', rank: 1 },
  v3: { plain: 'Archa', detail: 'v3: forest lost, held two summers', rank: 2 },
  improved: { plain: 'Archa', detail: 'improved', rank: 2 },
  hansen: { plain: 'Hansen world map', detail: 'Hansen GFC', rank: 3 },
};

function versionKey(version: string | null | undefined): string {
  return typeof version === 'string' ? version.trim() : '';
}

/** "Simple method (ΔNDVI threshold)": one line, for tooltips and captions. */
export function versionLabel(version: string | null | undefined): string {
  const v = versionKey(version);
  const known = VERSIONS[v];
  return known ? `${known.plain} (${known.detail})` : v || 'Unnamed method';
}

export function versionPlain(version: string | null | undefined): string {
  const v = versionKey(version);
  return VERSIONS[v]?.plain ?? (v || 'Unnamed method');
}

/** The technical name under the plain one, or null for a method the screen does not know. */
export function versionDetail(version: string | null | undefined): string | null {
  return VERSIONS[versionKey(version)]?.detail ?? null;
}

/** Our method gets the accent mark; the comparison methods stay neutral. */
export function isOurs(version: string | null | undefined): boolean {
  return version === 'v3' || version === 'improved';
}

/** Products the run names as Archa's own (the forest mask table): "Archa forest mask". */
export function isOurProduct(product: string | null | undefined): boolean {
  return typeof product === 'string' && /^\s*archa\b/i.test(product);
}

/** Archa's own row: v3 (the product) when the run has it, else the older "improved". */
export function oursOf<T extends { version: string }>(rows: readonly T[]): T | undefined {
  return rows.find((r) => r.version === 'v3') ?? rows.find((r) => r.version === 'improved');
}

/** The row of one method, when the run reports it. */
export function rowOf<T extends { version: string }>(rows: readonly T[], version: string): T | undefined {
  return rows.find((r) => r.version === version);
}

/**
 * "X of 10" for the pictogram rows: a measured share rounded to the nearest tenth (0.83 → 8).
 * Null when the metric is not measured or n is too small, so it never turns into "0 of 10".
 */
export function outOfTen(m: Metric | null | undefined): number | null {
  if (!isMeasured(m)) return null;
  return Math.min(10, Math.max(0, Math.round(m.value * 10)));
}

/** Baseline, Archa, Hansen; unknown versions keep their order after them. */
export function byVersion<T extends { version: string }>(rows: readonly T[]): T[] {
  const rank = (v: string) => VERSIONS[v]?.rank ?? 99;
  return [...rows].sort((a, b) => rank(a.version) - rank(b.version));
}

/** Groups rows by key, in order of first appearance. */
export function groupBy<T>(rows: readonly T[], key: (row: T) => string): { key: string; rows: T[] }[] {
  const out: { key: string; rows: T[] }[] = [];
  for (const row of rows) {
    const k = key(row);
    let group = out.find((g) => g.key === k);
    if (!group) {
      group = { key: k, rows: [] };
      out.push(group);
    }
    group.rows.push(row);
  }
  return out;
}

/** Only http(s) or relative links from the run files become hrefs. */
export function safeHref(raw: string | null | undefined): string | null {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s) return null;
  try {
    const u = new URL(s, window.location.href);
    return u.protocol === 'http:' || u.protocol === 'https:' ? s : null;
  } catch {
    return null;
  }
}
