// Data colours. MapLibre paint needs literal colours, so they live here (CSS twins in index.css).
// Cause and year palettes were checked with the dataviz validator against the dark panel (#141816):
//   causes — all-pairs CVD ΔE ≥ 12.8, normal-vision ΔE ≥ 19.4, contrast ≥ 3:1;
//   years  — one hue, monotone lightness, adjacent ΔL ≥ 0.06, darkest step 2.37:1.
// Cause colours are placeholders until Azamat picks the final three; keep them validated.
import { Axe, Construction, Flame, Leaf, type LucideIcon } from 'lucide-react';
import type { Cause, Level, Meta } from '@/api/types';

export { CAUSE_ORDER } from '@/lib/select';

export const BRAND = {
  obsidian: '#0b0d0c',
  ivory: '#f2f3ee',
  deepForest: '#1d4738',
  signal: '#c8f36a',
  satellite: '#87938b',
  mist: '#dce3da',
  panel: '#141816',
} as const;

export interface CauseStyle {
  label: string;
  color: string;
  icon: LucideIcon;
}

export const CAUSES: Record<Cause, CauseStyle> = {
  logging: { label: 'Logging', color: '#338ced', icon: Axe },
  fire: { label: 'Fire', color: '#e76624', icon: Flame },
  natural_degradation: { label: 'Natural degradation', color: '#00a888', icon: Leaf },
};

/** cause_detail = "construction": an icon on top of the logging colour. */
export const CONSTRUCTION = { label: 'Clearing for construction', icon: Construction } as const;

/** Loss year 2019 → 2025: older years darker, recent years brighter. */
export const YEAR_RAMP = ['#9a2068', '#b1387b', '#c84e8f', '#df63a4', '#e984b6', '#f2a3c8', '#f9c2db'] as const;

/**
 * Colour per loss year. Uses the `loss_year` raster legend from meta when it has one entry per year,
 * so patches and the raster agree; otherwise spreads YEAR_RAMP over the years.
 */
export function yearPalette(years: readonly number[], meta?: Meta | null): Record<number, string> {
  const out: Record<number, string> = {};
  const legend = meta?.layers.find((l) => l.id === 'loss_year')?.legend ?? [];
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
