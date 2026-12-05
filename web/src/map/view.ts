// Camera helpers shared by the map controls and the area menu.
import type { Map as MlMap } from 'maplibre-gl';
import type { ExportArea, Meta } from '@/api/types';
import { geometryBBox, type BBox } from '@/lib/geo';
import { flyMs } from '@/lib/motion';
import { resolveArea } from '@/lib/select';

/** Room for the map chrome when framing an area: tabs on top, buttons on the right, caption and legend below. */
export const FRAME_PADDING = { top: 64, right: 64, bottom: 52, left: 32 };

/** The visible map as [W, S, E, N], rounded to ~1 m. */
export function viewBBox(map: MlMap): BBox {
  const b = map.getBounds();
  const r = (x: number) => Math.round(x * 1e5) / 1e5;
  return [r(Math.max(-180, b.getWest())), r(Math.max(-85, b.getSouth())), r(Math.min(180, b.getEast())), r(Math.min(85, b.getNorth()))];
}

export function unionBBox(boxes: BBox[]): BBox | null {
  if (!boxes.length) return null;
  return boxes.reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);
}

/** Both districts together. */
export function districtsBBox(meta: Meta): BBox | null {
  return unionBBox(meta.districts.features.filter((f) => f.geometry).map((f) => geometryBBox(f.geometry)));
}

/** Frame the chosen area (or both districts). */
export function fitArea(map: MlMap, meta: Meta, area: ExportArea | null, padding = FRAME_PADDING): void {
  const r = area ? resolveArea(area, meta) : null;
  const b = r?.bbox ?? districtsBBox(meta);
  if (b) map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding, duration: flyMs(), linear: true, essential: true });
}
