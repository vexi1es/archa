// The selection rule (FRONTEND_BRIEF §5.6). The server must apply the same rule,
// otherwise "N patches will be exported" disagrees with the zip. A patch is selected when:
//   1. its polygon INTERSECTS the area (district, protected area, drawn polygon or map view);
//   2. its `year` lies in the period, both ends inclusive;
//   3. its `presumed_cause` is in the cause filter.
// Relative imports only: web/mock/plugin.ts imports this file under Node to build the mock zip.
import { booleanIntersects } from '@turf/boolean-intersects';
import type * as GeoJSON from 'geojson';
import type { Cause, ExportArea, ExportRequest, Meta, PatchFeature } from '../api/types';
import { bboxIntersects, bboxPolygon, featureName, geometryBBox, type AreaGeometry, type BBox } from './geo.ts';

export const CAUSE_ORDER: readonly Cause[] = ['logging', 'fire', 'natural_degradation'];

export interface Period {
  from: number;
  to: number;
}

export interface SelectionFilter {
  /** null = the whole study area (both districts) */
  area: ExportArea | null;
  period: Period;
  causes: readonly Cause[];
}

export type AreaSource = Pick<Meta, 'districts' | 'protected_areas'>;

export interface ResolvedArea {
  geometry: AreaGeometry;
  bbox: BBox;
  label: string;
}

function isAreaGeometry(g: GeoJSON.Geometry | null | undefined): g is AreaGeometry {
  return !!g && (g.type === 'Polygon' || g.type === 'MultiPolygon');
}

export function findNamedFeature(fc: GeoJSON.FeatureCollection, name: string): GeoJSON.Feature | null {
  return fc.features.find((f) => featureName(f) === name && isAreaGeometry(f.geometry)) ?? null;
}

/** Names offered in the area pickers, in file order. */
export function featureNames(fc: GeoJSON.FeatureCollection | undefined): string[] {
  if (!fc) return [];
  const out: string[] = [];
  for (const f of fc.features) {
    const n = featureName(f);
    if (n && isAreaGeometry(f.geometry) && !out.includes(n)) out.push(n);
  }
  return out;
}

/** Turns an ExportArea into a geometry. Returns null when a named area is not in meta. */
export function resolveArea(area: ExportArea, src: AreaSource): ResolvedArea | null {
  switch (area.type) {
    case 'district':
    case 'protected_area': {
      const f = findNamedFeature(area.type === 'district' ? src.districts : src.protected_areas, area.name);
      if (!f || !isAreaGeometry(f.geometry)) return null;
      return { geometry: f.geometry, bbox: geometryBBox(f.geometry), label: area.name };
    }
    case 'polygon':
      return { geometry: area.geometry, bbox: geometryBBox(area.geometry), label: 'Drawn area' };
    case 'view':
      return { geometry: bboxPolygon(area.bbox), bbox: area.bbox, label: 'Map view' };
  }
}

const bboxCache = new WeakMap<object, BBox>();
function patchBBox(f: PatchFeature): BBox {
  let b = bboxCache.get(f.geometry);
  if (!b) {
    b = geometryBBox(f.geometry);
    bboxCache.set(f.geometry, b);
  }
  return b;
}

export function intersectsArea(f: PatchFeature, area: ResolvedArea): boolean {
  if (!bboxIntersects(patchBBox(f), area.bbox)) return false; // cheap reject first
  return booleanIntersects(f, area.geometry);
}

/**
 * Applies the selection rule. Returns null when the area cannot be resolved
 * (for example a protected-area name that is missing from meta).
 */
export function selectPatches(
  features: readonly PatchFeature[],
  filter: SelectionFilter,
  src: AreaSource,
): PatchFeature[] | null {
  const resolved = filter.area ? resolveArea(filter.area, src) : null;
  if (filter.area && !resolved) return null;
  const causes = new Set<Cause>(filter.causes);
  const { from, to } = filter.period;
  const out: PatchFeature[] = [];
  for (const f of features) {
    const p = f.properties;
    if (p.year < from || p.year > to) continue;
    if (!causes.has(p.presumed_cause)) continue;
    if (resolved && !intersectsArea(f, resolved)) continue;
    out.push(f);
  }
  return out;
}

/** Order of the Loss sites list: largest patch first (a product decision, not an accuracy claim), then id. */
export function byArea(a: PatchFeature, b: PatchFeature): number {
  return b.properties.area - a.properties.area || a.properties.id.localeCompare(b.properties.id);
}

/** The server's priority order (meta.priority_rule), the server's default order (meta.priority_rule):
 *  flagged patches last, then priority score, then area, then id. */
export function byPriority(a: PatchFeature, b: PatchFeature): number {
  const flagged = (f: PatchFeature) => (f.properties.flags?.length ? 1 : 0);
  return (
    flagged(a) - flagged(b) ||
    b.properties.priority_score - a.properties.priority_score ||
    b.properties.area - a.properties.area ||
    a.properties.id.localeCompare(b.properties.id)
  );
}

export interface SelectionSummary {
  count: number;
  areaHa: number;
  /** every year of `years`, zeros included */
  byYear: { year: number; ha: number; n: number }[];
  /** every cause in CAUSE_ORDER, zeros included */
  byCause: { cause: Cause; ha: number; n: number }[];
}

export function summarize(features: readonly PatchFeature[], years: readonly number[]): SelectionSummary {
  const y = new Map<number, { ha: number; n: number }>(years.map((yr) => [yr, { ha: 0, n: 0 }]));
  const c = new Map<Cause, { ha: number; n: number }>(CAUSE_ORDER.map((k) => [k, { ha: 0, n: 0 }]));
  let areaHa = 0;
  for (const f of features) {
    const p = f.properties;
    areaHa += p.area;
    const yy = y.get(p.year);
    if (yy) {
      yy.ha += p.area;
      yy.n += 1;
    }
    const cc = c.get(p.presumed_cause);
    if (cc) {
      cc.ha += p.area;
      cc.n += 1;
    }
  }
  return {
    count: features.length,
    areaHa,
    byYear: [...y].map(([year, v]) => ({ year, ...v })),
    byCause: [...c].map(([cause, v]) => ({ cause, ...v })),
  };
}

export function toExportRequest(area: ExportArea, period: Period, causes: readonly Cause[]): ExportRequest {
  return { area, period: { from: period.from, to: period.to }, causes: [...causes] };
}

/** UI name of an area; null = the whole study area. */
export function areaLabel(area: ExportArea | null, wholeArea = 'Bostanlyk + Zaamin'): string {
  if (!area) return wholeArea;
  switch (area.type) {
    case 'district':
    case 'protected_area':
      return area.name;
    case 'polygon':
      return 'Drawn area';
    case 'view':
      return 'Map view';
  }
}

/** Short, file-name-safe description of an area: "bostanlyk", "polygon", "view". */
export function areaSlug(area: ExportArea): string {
  if (area.type === 'district' || area.type === 'protected_area') {
    return area.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || area.type;
  }
  return area.type;
}
