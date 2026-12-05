import booleanIntersects from '@turf/boolean-intersects'
import bbox from '@turf/bbox'
import type { Feature, Polygon, MultiPolygon } from 'geojson'
import type { Meta, PatchFeature } from '../api/types'
import type { AreaChoice } from '../store'

type Box = [number, number, number, number]

const overlaps = (a: Box, b: Box) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1]

/** The area as a GeoJSON feature, or null for "all". Same outlines as the server uses for export. */
export function areaFeature(area: AreaChoice, meta: Meta | undefined): Feature<Polygon | MultiPolygon> | null {
  if (area.type === 'all' || !meta) return null
  if (area.type === 'polygon') return { type: 'Feature', properties: {}, geometry: area.geometry }
  const fc = area.type === 'district' ? meta.districts : meta.protected_areas
  return (fc.features.find((f) => f.properties.name === area.name) as Feature<Polygon | MultiPolygon>) ?? null
}

/** SPEC §14.4 selection rule: intersects the area, year in the period, cause in the filter. */
export function selectPatches(
  patches: PatchFeature[],
  opts: { from: number; to: number; causes: string[]; area: Feature<Polygon | MultiPolygon> | null },
): PatchFeature[] {
  const areaBox = opts.area ? (bbox(opts.area) as Box) : null
  return patches.filter((p) => {
    const pr = p.properties
    if (pr.year < opts.from || pr.year > opts.to || !opts.causes.includes(pr.presumed_cause)) return false
    if (!opts.area || !areaBox) return true
    if (!overlaps(bbox(p) as Box, areaBox)) return false
    return booleanIntersects(p, opts.area)
  })
}

/** Default order (D38): flagged patches last, then priority score, area and id. */
export function defaultOrder(a: PatchFeature, b: PatchFeature): number {
  const fa = (a.properties.flags?.length ?? 0) > 0 ? 1 : 0
  const fb = (b.properties.flags?.length ?? 0) > 0 ? 1 : 0
  return fa - fb || b.properties.priority_score - a.properties.priority_score || b.properties.area - a.properties.area || a.properties.id.localeCompare(b.properties.id)
}
