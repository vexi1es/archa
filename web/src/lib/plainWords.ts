// "In plain words": a few short sentences about one loss patch for someone who has never seen a satellite index
// (the mentors' "explain it to a grandmother" test; audit/reports/ai-research.md §3.1).
// The browser builds it from the patch fields the card already has. There is no network, no key and no language
// model: it is a fixed template, so the same patch always gets the same text, and every number in it is formatted by
// the same functions as the rest of the card. A field that is missing or null simply drops its phrase.
// Wording rules: FRONTEND_BRIEF §8 (presumed cause, field check; never "illegal", "verified", "accurate"…).
import type { PatchProps } from '@/api/types';
import { CAUSES, CONSTRUCTION, groupOf } from '@/lib/colors';
import { formatArea, formatDate, formatFixed } from '@/lib/format';

/** Fields that night/app adds to the contract. They are optional here, so the text works with and without them. */
export type PlainInput = PatchProps & {
  /** "Clearing for construction (presumed)" and so on: the cause as the UI states it */
  cause_label?: string | null;
  /** AlphaEarth embedding change 2018→2025, as a tier fixed before any label by people inside the map */
  ai_tier?: 'high' | 'low' | null;
};

/** The whole text stays short enough to read in one breath. */
export const PLAIN_MAX = 420;
/** DECISIONS 06:55: the only phrase for field checks, everywhere. */
export const PLAIN_CHECK = 'Field check needed.';
/** Words the product never says (FRONTEND_BRIEF §8, SPEC §2.3). The check script runs every patch through it. */
export const PLAIN_BANNED =
  /\b(illegal|violation|damage|live|real-?time|near-real-time|alerts?|species|individual trees|tree count|crowns?|exact|precise|accura(te|cy)|deep learning|ai-powered|field-verified|verified|wrong|forecast|predict(s|ed|ion)?|risk)\b/i;

export interface PlainText {
  /** what, where and when, the presumed cause, and the field-check line: always shown */
  summary: string;
  /** why we think so: greenness, fire and the two cross-checks. Shown on request; null if nothing */
  why: string | null;
  /** everything in reading order, for copying */
  full: string;
}

const nf0 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const ok = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const upperFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** "Tree removal by people" → "tree removal by people"; an acronym ("NDVI …") stays as it is */
const lowerFirst = (s: string) => (/^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);

/** Which optional phrases to keep: when the text is too long they are dropped in this order (least useful first). */
interface Keep {
  road: boolean;
  fireDate: boolean;
  slope: boolean;
  hansen: boolean;
  ai: boolean;
}
const STEPS: Keep[] = [
  { road: true, fireDate: true, slope: true, hansen: true, ai: true },
  { road: false, fireDate: true, slope: true, hansen: true, ai: true },
  { road: false, fireDate: false, slope: true, hansen: true, ai: true },
  { road: false, fireDate: false, slope: false, hansen: true, ai: true },
  { road: false, fireDate: false, slope: false, hansen: false, ai: true },
  { road: false, fireDate: false, slope: false, hansen: false, ai: false },
];

/** "an 18° slope": 8, 11, 18 and 80–89 are said with a vowel sound */
const article = (n: number) => (n === 8 || n === 11 || n === 18 || (n >= 80 && n <= 89) ? 'an' : 'a');

function place(p: PlainInput): string | null {
  if (p.protected_area) return `in ${p.protected_area}`;
  if (p.district) return /\bdistrict\b/i.test(p.district) ? `in ${p.district}` : `in ${p.district} district`;
  return null;
}

/** "on a 30° slope, about 3 m from a road". Road distance: to 1 m up to 10 m, then to 10 m; over 2 km "far from roads". */
function terrain(p: PlainInput, keep: Keep): string | null {
  const bits: string[] = [];
  if (keep.slope && ok(p.slope_deg)) {
    const s = Math.round(p.slope_deg);
    bits.push(s < 2 ? 'on flat ground' : `on ${article(s)} ${s}° slope`);
  }
  if (keep.road && ok(p.dist_road_m)) {
    const d = p.dist_road_m;
    if (d > 2000) bits.push('far from roads');
    else if (d < 1) bits.push('right next to a road');
    else bits.push(`about ${nf0.format(d <= 10 ? Math.round(d) : Math.round(d / 10) * 10)} m from a road`);
  }
  return bits.length ? bits.join(', ') : null;
}

/** "0.27 ha of tree cover was lost between summer 2022 and summer 2023 in Ugam-Chatkal National Park, on a 30° slope." */
function whatWhereWhen(p: PlainInput, keep: Keep): string {
  const when = ok(p.year) ? ` between summer ${p.year - 1} and summer ${p.year}` : '';
  const where = place(p);
  const ground = terrain(p, keep);
  return `${formatArea(p.area)} of tree cover was lost${when}${where ? ` ${where}` : ''}${ground ? `, ${ground}` : ''}.`;
}

function cause(p: PlainInput): string {
  const fromServer = ((p as { cause_group?: string | null }).cause_group === 'other_human_clearing'
    ? 'Other clearing by people'
    : p.cause_label
  )?.replace(/\s*\(presumed\)\s*$/i, '').trim();
  const label =
    fromServer || (p.cause_detail === 'construction' ? CONSTRUCTION.label : CAUSES[p.presumed_cause]?.label) || 'unknown';
  return `Presumed cause: ${lowerFirst(label)}.`;
}

function fire(p: PlainInput, keep: Keep): string | null {
  if (!ok(p.firms_count)) return null;
  if (p.firms_count === 0) return 'satellites saw no fire here';
  const n = p.firms_count;
  const latest = keep.fireDate && p.firms_nearest_date ? ` (latest ${formatDate(p.firms_nearest_date)})` : '';
  return `satellites saw ${nf0.format(n)} fire hotspot${n === 1 ? '' : 's'} nearby${latest}`;
}

/** "Greenness (NDVI) fell from 0.48 to 0.21 and stayed low the following summer; satellites saw no fire here." */
function evidence(p: PlainInput, keep: Keep): string | null {
  let green: string | null = null;
  let fell = false;
  if (ok(p.ndvi_before) && ok(p.ndvi_after)) {
    fell = p.ndvi_after < p.ndvi_before;
    green = `greenness (NDVI) ${fell ? 'fell' : 'went'} from ${formatFixed(p.ndvi_before)} to ${formatFixed(p.ndvi_after)}`;
  } else if (ok(p.d_ndvi) && p.d_ndvi !== 0) {
    fell = p.d_ndvi < 0;
    green = `greenness (NDVI) ${fell ? 'fell' : 'rose'} by ${formatFixed(Math.abs(p.d_ndvi))}`;
  }
  if (green && fell) {
    if (p.persistence === 'confirmed') green += ' and stayed low the following summer';
    else if (p.persistence === 'unconfirmed') green += ' (the following summer has not confirmed it yet)';
  }
  const parts = [green, fire(p, keep)].filter((s): s is string => !!s);
  return parts.length ? `${upperFirst(parts.join('; '))}.` : null;
}

/** The two independent cross-checks: the AlphaEarth tier and Hansen Global Forest Change. Hansen is never "wrong". */
function crossChecks(p: PlainInput, keep: Keep): string | null {
  const bits: string[] = [];
  if (keep.ai && p.ai_tier === 'high') bits.push('a second AI model (AlphaEarth) also sees strong change here');
  // In Zaamin's sparse juniper no site reaches "strong", so "weak" there says nothing about the site: not mentioned.
  else if (keep.ai && p.ai_tier === 'low' && p.district !== 'Zaamin')
    bits.push('a second AI model (AlphaEarth) sees only weak change here');
  if (keep.hansen && ok(p.hansen_overlap)) {
    if (p.hansen_overlap >= 0.5)
      bits.push(`Hansen Global Forest Change also maps loss here${ok(p.hansen_year) ? ` (${p.hansen_year})` : ''}`);
    else if (p.hansen_overlap > 0) bits.push('Hansen Global Forest Change partly maps loss here');
    else bits.push('Hansen Global Forest Change does not map loss here');
  }
  return bits.length ? `${upperFirst(bits.join('; '))}.` : null;
}

// No false-alarm flags here: they are not an approved card feature (brief §9; audit F-13 took them out of the card).

function build(p: PlainInput, keep: Keep): PlainText {
  const first = whatWhereWhen(p, keep);
  const presumed = cause(p);
  const why = [evidence(p, keep), crossChecks(p, keep)].filter((s): s is string => !!s);
  return {
    summary: [first, presumed, PLAIN_CHECK].join(' '),
    why: why.length ? why.join(' ') : null,
    full: [first, presumed, ...why, PLAIN_CHECK].join(' '),
  };
}

/** causeShort's words per group (MERGE.md: measured to fit a list row at 1280 px). */
const CAUSE_SHORT: Record<ReturnType<typeof groupOf>, string> = {
  construction: 'Construction',
  other_human_clearing: 'Other clearing',
  natural_degradation: 'Natural degradation',
  fire: 'Fire',
};

/**
 * The cause in one or two words, for list rows and map labels where the full label does not fit at 1280 px:
 * Construction · Other clearing · Natural degradation · Fire. The group comes from groupOf() in lib/colors (the
 * pipeline's cause_group, else cause_detail / presumed_cause), so every screen groups the same way; the full wording
 * (causeLabel in lib/colors) goes in the row's title and aria label. Added by area D (right column); additive only.
 */
export function causeShort(p: Pick<PlainInput, 'presumed_cause' | 'cause_detail' | 'cause_group'>): string {
  return CAUSE_SHORT[groupOf(p)];
}

/** The text for one patch, at most PLAIN_MAX characters: optional phrases are dropped until it fits. */
export function plainWords(p: PlainInput): PlainText {
  let text = build(p, STEPS[0]);
  for (const keep of STEPS.slice(1)) {
    if (text.full.length <= PLAIN_MAX) break;
    text = build(p, keep);
  }
  return text;
}
