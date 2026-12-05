// Data colours. MapLibre paint needs literal colours, so they live here (CSS twins in index.css).
// The UI is the light deck look (ivory page, paper cards). Cause colours were checked with the dataviz validator
// on the light surface: lightness band, chroma floor, adjacent CVD ΔE ≥ 11.6, normal-vision ΔE ≥ 25.9, contrast ≥ 3:1.
// Year colours come from the server's loss_year legend when meta has one (patches and raster must agree);
// YEAR_RAMP is only the fallback.
// Cause colours are placeholders until Azamat picks the final three; keep them validated.
import { Axe, Construction, Flame, Leaf, type LucideIcon } from 'lucide-react';
import type { Cause, CauseGroup, Level, Meta } from '@/api/types';

export { CAUSE_ORDER } from '@/lib/select';

export const BRAND = {
  obsidian: '#0b0d0c',
  ink: '#0b0d0c',
  ink3: '#5c6761',
  ivory: '#f2f3ee',
  paper: '#fafaf6',
  sage: '#e3e9e0',
  deepForest: '#1d4738',
  signal: '#c8f36a',
  satellite: '#87938b',
  mist: '#dce3da',
  /** card surface behind charts and legends */
  panel: '#fafaf6',
} as const;

export interface CauseStyle {
  label: string;
  color: string;
  icon: LucideIcon;
}

export const CAUSES: Record<Cause, CauseStyle> = {
  logging: { label: 'Clearing by people', color: '#2f7fd8', icon: Axe },
  fire: { label: 'Fire', color: '#d9601f', icon: Flame },
  natural_degradation: { label: 'Natural degradation', color: '#00967a', icon: Leaf },
};

/**
 * cause_group (pipeline/archa/causes.py): how the map colours sites "by cause". Labels are legend names;
 * the full wording is each site's cause_label ("Clearing for construction (presumed)").
 */
// Design system (TEAM/design/DESIGN_SYSTEM.md): construction is the clearing colour plus the construction icon,
// never a fourth hue. So both clearing groups share --cause-logging.
export const CAUSE_GROUPS: Record<CauseGroup, { label: string; short: string; color: string }> = {
  construction: { label: 'Clearing for construction', short: 'Construction', color: '#2f7fd8' },
  other_human_clearing: { label: 'Other clearing by people', short: 'Clearing', color: '#2f7fd8' },
  natural_degradation: { label: 'Natural degradation', short: 'Natural', color: '#00967a' },
  fire: { label: 'Fire', short: 'Fire', color: '#d9601f' },
};
/** One cause vocabulary on every screen: four groups, always in this order. */
export const CAUSE_GROUP_ORDER: readonly CauseGroup[] = ['construction', 'other_human_clearing', 'natural_degradation', 'fire'];
/** The task's class behind each group: the cause filter and the export still work on presumed_cause. */
export const GROUP_CLASS: Record<CauseGroup, Cause> = {
  construction: 'logging',
  other_human_clearing: 'logging',
  natural_degradation: 'natural_degradation',
  fire: 'fire',
};
/** A site's group: cause_group from the pipeline, else derived from the task class. */
export function groupOf(p: { cause_group?: CauseGroup | null; cause_detail?: string | null; presumed_cause: Cause }): CauseGroup {
  if (p.cause_group && Object.hasOwn(CAUSE_GROUPS, p.cause_group)) return p.cause_group;
  if (p.cause_detail === 'construction') return 'construction';
  return p.presumed_cause === 'logging' ? 'other_human_clearing' : p.presumed_cause;
}

/** The cause as the UI states it: the site's cause_label, else the task class with "(presumed)". */
export function causeLabel(p: { cause_label?: string | null; presumed_cause: Cause; cause_detail?: string | null; cause_group?: string | null }): string {
  // the panel's name for this group (the data's label says "Tree removal by people, purpose unknown")
  if (p.cause_group === 'other_human_clearing') return 'Other clearing by people (presumed)';
  if (p.cause_label) return p.cause_label;
  if (p.cause_detail === 'construction') return 'Clearing for construction (presumed)';
  return `${CAUSES[p.presumed_cause]?.label ?? p.presumed_cause} (presumed)`;
}

/** cause_detail = "construction": an icon on top of the logging colour. */
export const CONSTRUCTION = { label: 'Clearing for construction', icon: Construction } as const;

/** Loss year 2019 → 2025: older years darker, recent years brighter. */
export const YEAR_RAMP = ['#9a2068', '#b1387b', '#c84e8f', '#df63a4', '#e984b6', '#f2a3c8', '#f9c2db'] as const;

/**
 * Colour per loss year. Uses a loss raster legend from meta (`loss_year`, or any layer whose legend has one
 * entry per year) when there is one, so patches and the raster agree; otherwise spreads YEAR_RAMP over the years.
 */
export function yearPalette(years: readonly number[], meta?: Meta | null): Record<number, string> {
  const out: Record<number, string> = {};
  const layers = meta?.layers ?? [];
  const byYear = (l: Meta['layers'][number]) => l.legend?.length >= 3 && l.legend.every((i) => /^\d{4}$/.test(i.value));
  const legend = (layers.find((l) => l.id === 'loss_year') ?? layers.find(byYear))?.legend ?? [];
  for (const item of legend) {
    const y = Number(item.value);
    if (Number.isInteger(y) && years.includes(y)) out[y] = item.color;
  }
  if (years.every((y) => out[y])) return out;
  years.forEach((y, i) => {
    const t = years.length === 1 ? 1 : i / (years.length - 1);
    out[y] = YEAR_RAMP[Math.round(t * (YEAR_RAMP.length - 1))];
  });
  return out;
}

export const PRIORITY: Record<Level, { bars: 1 | 2 | 3 }> = {
  High: { bars: 3 },
  Medium: { bars: 2 },
  Low: { bars: 1 },
};
