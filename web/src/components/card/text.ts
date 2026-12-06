// Pure text helpers for the patch card (no React). Wording rules: FRONTEND_BRIEF §8.
import type { Conf, Meta } from '@/api/types';

const MINUS = '−';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const CONF_LABEL: Record<Conf, string> = {
  // rule strength, not a validated confidence (blind labels disagree with it)
  high: 'Rules matched: strong',
  medium: 'Rules matched: partial',
  low: 'Rules matched: weak',
};

/** Under the presumed cause, as on the deck: the cause is a guess until someone checks on the ground. */
export const CAUSE_CAPTION = 'Causes are presumed · field check needed';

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

/**
 * A plain sentence for a checklist rule, matched on its leading token; null for an unknown rule.
 * The thresholds and distances stay in the rule itself, which is shown as is.
 */
export function ruleMeaning(rule: string): string | null {
  const r = rule.trim();
  if (/^(Δ|d)NDVI\b/i.test(r)) return 'Greenness dropped between the two summers';
  if (/^Δ\s?(Brightness|BSI)\b/i.test(r)) {
    // "ΔBrightness < 0.03" is the opposite test (degradation): the ground stayed about as bright
    return /[<≤]/.test(r) ? 'The ground did not get much brighter (little new bare soil)' : 'The ground got brighter (more bare soil)';
  }
  if (/^Δ\s?NDBI\b/i.test(r)) return 'More built-up ground (roads or buildings)';
  if (/^dNBR\b/i.test(r)) return 'Burn signal: the change looks like a burn scar';
  if (/^No\s+FIRMS\b/i.test(r)) return 'No fire was seen by satellite near this patch';
  if (/^FIRMS\b/i.test(r)) return 'A fire was seen by satellite near this patch';
  if (/^Persist/i.test(r)) return 'Still bare the next summer';
  return null;
}

/**
 * The plain label of a checklist rule, shown in the row (DECISIONS 06:55, copy.md E; the eight rules of the
 * server's process.py:121–128). The raw rule goes in the row's title. Unknown rules: null (the raw rule is shown).
 */
export function plainRule(rule: string): string | null {
  const r = rule.trim();
  const num = (s: string) => /(\d*\.\d+|\d+)/.exec(s)?.[1] ?? null;
  if (/^dNBR\b/i.test(r)) {
    if (/darker/i.test(r)) return 'Severe burn signal, darker ground';
    const t = num(r.replace(/^dNBR/i, ''));
    return t ? `Burn index fell by ${t} or more` : 'Burn index fell';
  }
  if (/^No\s+FIRMS\b/i.test(r)) return 'No fire seen by satellite nearby';
  if (/FIRMS/i.test(r)) {
    const km = /within\s+(\d+(?:\.\d+)?)\s*km/i.exec(r)?.[1];
    return km ? `Fire seen by satellite within ${km} km` : 'Fire seen by satellite nearby';
  }
  if (/^Sharp\b|one-off/i.test(r)) return 'Greenness fell sharply in one year';
  if (/^Brighter\b/i.test(r)) return 'Ground got brighter (bare soil)';
  if (/^Compact\b/i.test(r)) return 'Compact shape, like a cleared plot';
  if (/^Gradual\b|Sen'?s slope/i.test(r)) return 'Slow decline over 3 or more years';
  if (/^Built-?up\b|NDBI/i.test(r)) return 'More roads or buildings';
  if (/^(Δ|d)NDVI\b/i.test(r)) return 'Greenness dropped between the two summers';
  if (/^Persist/i.test(r)) return 'Still bare the next summer';
  return null;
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

/**
 * Caption under the snapshot pair, brief v1.1 §3.2: "Sentinel-2 {level}, Jul–Aug 2018 / 2025", as comma-joined
 * parts ["Sentinel-2 L1C", "Jul–Aug 2018 / 2025"]. The months come from meta.sensor.window ("Jul–Aug" from
 * `archa serve`; years in it are ignored), the years from the two true-colour layers. Empty without a sensor.
 */
export function snapshotCaption(sensor: Meta['sensor'] | null | undefined, years: readonly number[]): string[] {
  if (!sensor) return [];
  const name = (sensor.name ?? '').trim();
  const level = (sensor.level ?? '').trim();
  const instrument = level && !name.includes(level) ? `${name} ${level}`.trim() : name;
  const months = monthWindow(
    (sensor.window ?? '')
      .replace(/\b(19|20)\d{2}\b/g, ' ')
      .replace(/\b(and|to)\b|[,/]/g, ' ')
      .replace(/\s+/g, ' '),
  );
  const when = [months, years.join(' / ')].filter(Boolean).join(' ');
  return [instrument, when].filter(Boolean);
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
