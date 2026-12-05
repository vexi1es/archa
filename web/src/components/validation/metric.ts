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

const VERSIONS: Record<string, { label: string; rank: number }> = {
  baseline: { label: 'Baseline (ΔNDVI threshold)', rank: 0 },
  improved: { label: 'Archa (improved)', rank: 1 },
  hansen: { label: 'Hansen GFC', rank: 2 },
};

export function versionLabel(version: string | null | undefined): string {
  const v = typeof version === 'string' ? version.trim() : '';
  return VERSIONS[v]?.label ?? (v || 'Unnamed method');
}

/** Our method gets the accent mark; the comparison methods stay neutral. */
export function isOurs(version: string | null | undefined): boolean {
  return version === 'improved';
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
