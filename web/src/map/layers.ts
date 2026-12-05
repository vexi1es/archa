// Helpers for meta.layers (brief §4): the layer list and legends come from the server, never from code.
import type { LayerInfo, LegendItem, Meta } from '@/api/types';

/** True-colour layers are backgrounds (one at a time); everything else is an overlay. */
export const isBasemap = (l: Pick<LayerInfo, 'id'>) => l.id.startsWith('truecolor');

/** truecolor_2025 when the server has it, else the first true-colour layer. */
export function defaultBasemap(meta: Meta | undefined): string | null {
  const ids = meta?.layers.filter(isBasemap).map((l) => l.id) ?? [];
  return ids.includes('truecolor_2025') ? 'truecolor_2025' : (ids[0] ?? null);
}

/** MapLibre needs absolute tile URLs; `new URL()` would percent-encode the {z}/{x}/{y} braces. */
export const tileUrl = (t: string) => (t.startsWith('/') ? window.location.origin + t : t);

/** "No data" is hatched in legends: it is not "non-forest". */
export const isNoData = (i: LegendItem) => /no[\s_-]?data/i.test(`${i.value} ${i.label}`);

/** One entry per loss year, e.g. the loss_year raster. */
export const isYearLegend = (items: readonly LegendItem[]) =>
  items.length >= 3 && items.every((i) => /^\d{4}$/.test(i.value));

/** ΔNDVI-style legends: a continuous diverging ramp. */
export const isDivergingLegend = (l: LayerInfo) =>
  l.id.startsWith('dndvi') ||
  (l.legend.length >= 5 &&
    l.legend.every((i) => Number.isFinite(Number(i.value))) &&
    l.legend.some((i) => Number(i.value) < 0));
