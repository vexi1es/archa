// Pure text helpers for the patch card (no React). Wording rules: FRONTEND_BRIEF §8.
import type { Conf, Meta } from '@/api/types';

const MINUS = '−';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const CONF_LABEL: Record<Conf, string> = {
  high: 'High confidence',
  medium: 'Medium confidence',
  low: 'Low confidence',
};

/** A hyphen used as a minus sign becomes a true minus: "-0.37" → "−0.37". Other text is left alone. */
export function typographicMinus(s: string): string {
  return s.replace(/(^|[\s(=≤≥<>])-(?=\.?\d)/g, `$1${MINUS}`);
}

export interface Reason {
  label: string;
  /** "+2"; null when the item carries no points */
  points: string | null;
}

/**
 * priority_reasons is a ready-made string shown as is (brief §5.1). It is only split into its items:
 * "protected area +2; slope ≥ 25° +1" → [{ label: "protected area", points: "+2" }, …].
 */
export function splitReasons(s: string | null | undefined): Reason[] {
  if (!s) return [];
  return s
    .split(';')
    .map((x) => x.trim())
    .filter(Boolean)
    .map((item) => {
      const m = /^(.*\S)\s+([+\-−]\s?\d+(?:\.\d+)?)$/.exec(item);
      // "dNBR ≥ -0.27" is a threshold, not points
      if (!m || /[≥≤<>=]$/.test(m[1])) return { label: item, points: null };
      return { label: m[1], points: typographicMinus(m[2].replace(/\s/g, '')) };
    });
}

/** "possible_grass_drought" → "Check: possible grass drought" */
export function flagText(flag: string): string {
  return `Check: ${flag.replace(/_/g, ' ').replace(/\s+/g, ' ').trim()}`;
}

/** "07-01..08-31" or "7..8" → "Jul–Aug"; anything else is returned trimmed. */
function monthWindow(w: string): string {
  const m = /^\s*(\d{1,2})(?:-\d{1,2})?\s*(?:\.\.|–|—|-|to)\s*(\d{1,2})(?:-\d{1,2})?\s*$/.exec(w);
  if (!m) return w.trim();
  const a = MONTHS[Number(m[1]) - 1];
  const b = MONTHS[Number(m[2]) - 1];
  if (!a || !b) return w.trim();
  return a === b ? a : `${a}–${b}`;
}

function joinYears(years: readonly number[]): string {
  if (years.length <= 1) return years.map(String).join('');
  return `${years.slice(0, -1).join(', ')} and ${years[years.length - 1]}`;
}

/**
 * Sensor, dates and CRS under the snapshots (jury rule, brief §3.1 / §10), as comma-joined parts:
 * ["Sentinel-2 L1C", "Jul–Aug 2018 and 2025", "EPSG:32642"]. Built from meta.sensor; a window that
 * already names years is used as is. Empty when meta has no sensor.
 */
export function snapshotCaption(sensor: Meta['sensor'] | null | undefined, years: readonly number[]): string[] {
  if (!sensor) return [];
  const name = (sensor.name ?? '').trim();
  const level = (sensor.level ?? '').trim();
  const instrument = level && !name.includes(level) ? `${name} ${level}`.trim() : name;
  const w = (sensor.window ?? '').trim();
  const when = /\b(19|20)\d{2}\b/.test(w) ? w : [monthWindow(w), joinYears(years)].filter(Boolean).join(' ');
  return [instrument, when, (sensor.area_crs ?? '').trim()].filter(Boolean);
}

/** Google Earth on the patch centre (view only: nothing is sent back to Archa). */
export function earthUrl(lon: number, lat: number): string {
  return `https://earth.google.com/web/@${lat.toFixed(6)},${lon.toFixed(6)},1500a,1200d,35y,0h,45t,0r`;
}

/** Priority score as sent: integers plain, fractions with one decimal. */
export function formatScore(x: number | null | undefined): string {
  if (typeof x !== 'number' || !Number.isFinite(x)) return '—';
  return Number.isInteger(x) ? String(x) : x.toFixed(1);
}

/**
 * Clipboard write with a fallback for plain-http hosts (no Clipboard API outside secure contexts,
 * e.g. the demo laptop opened by LAN IP). Resolves false when both ways fail.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (window.isSecureContext && navigator.clipboard) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to the legacy path
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}
