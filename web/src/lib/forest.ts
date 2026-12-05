// Forest totals for the chosen area, from /api/stats (brief v1.1 §3.1, SPEC §9.8): `summary` for both districts,
// `units` for one district or protected area. A drawn area or the map view has no forest figures.
import type { ExportArea, Stats } from '@/api/types';

export interface ForestFigures {
  f2018: number | null;
  f2025: number | null;
  /** share of the area inside the analysed territory, 0–1 */
  analysed: number | null;
  /** NDVI drop only → woody land, one summer → held two summers (the product), all years */
  funnel: { baseline: number | null; v2: number | null; v3: number | null };
}

const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null);

/** `undefined` while stats load, `null` when there are none (custom area, unit missing, stats not computed). */
export function forestFor(area: ExportArea | null, stats: Stats | undefined): ForestFigures | null | undefined {
  if (area && (area.type === 'polygon' || area.type === 'view')) return null;
  if (!stats) return undefined;
  if (!area) {
    const s = stats.summary;
    return s
      ? {
          f2018: s.forest_2018_ha,
          f2025: s.forest_2025_ha,
          analysed: s.analysed_share,
          funnel: { baseline: num(s.loss_baseline_ha), v2: num(s.loss_v2_candidates_ha), v3: num(s.loss_ha) },
        }
      : null;
  }
  const u = (stats.units ?? []).find((r) => r.unit === area.name && r.unit_type === area.type);
  return u
    ? {
        f2018: u.forest_2018_ha,
        f2025: u.forest_2025_ha,
        analysed: u.analysed_share,
        funnel: { baseline: num(u.loss_baseline_ha), v2: num(u.loss_v2_candidates_ha), v3: num(u.loss_v3_raster_ha) },
      }
    : null;
}

export const isCustomArea = (area: ExportArea | null) => area?.type === 'polygon' || area?.type === 'view';

/** A FIFA pitch, 105 × 68 m, in hectares: the deck's "football fields of forest". */
export const FOOTBALL_FIELD_HA = 0.714;
