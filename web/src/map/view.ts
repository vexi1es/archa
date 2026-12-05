// Camera helpers shared by the map controls and the area menu.
import type { Map as MlMap } from 'maplibre-gl';
import type { ExportArea, Meta } from '@/api/types';
import { geometryBBox, type BBox } from '@/lib/geo';
import { flightMs } from '@/lib/motion';
import { resolveArea } from '@/lib/select';

/** Room for the map chrome when framing an area: tabs on top, buttons on the right, caption and legend below. */
export const FRAME_PADDING = { top: 64, right: 64, bottom: 52, left: 32 };

type Padding = { top: number; right: number; bottom: number; left: number };

/** Room around one patch: tabs on top, the tool rail on the right, the caption below;
 *  the legend (bottom right) is avoided by measuring it at move time. */
export function patchPadding(map: MlMap): Padding {
  const frame = map.getContainer().getBoundingClientRect();
  const legend = document.querySelector('section[aria-label="Legend"]')?.getBoundingClientRect();
  const right = legend && legend.width > 0 ? Math.round(frame.right - legend.left + 16) : 64;
  return { top: 72, right: Math.max(64, Math.min(right, frame.width / 2)), bottom: 60, left: 48 };
}

/** The one camera move. A short hop (Δzoom < 2 and under 6 screens) eases, so the zoom never dips;
 *  a long trip flies. Duration from flightMs(); 0 with reduced motion.
 *  6, not 4: the closest patches in priority order are ~4.6 screens apart on a 1280 px window (3.8 km at z15.5);
 *  the next ones are 8+ screens apart, and a pan that long reads better as a flight. */
export function moveCamera(map: MlMap, b: BBox, padding: Padding = FRAME_PADDING, maxZoom?: number): void {
  // maxZoom only when given: MapLibre merges options, and an explicit undefined would make the zoom NaN
  const cam = map.cameraForBounds(
    [
      [b[0], b[1]],
      [b[2], b[3]],
    ],
    maxZoom === undefined ? { padding } : { padding, maxZoom },
  );
  if (!cam?.center || cam.zoom === undefined) return;
  const canvas = map.getCanvas();
  const w = canvas.clientWidth || 1;
  const h = canvas.clientHeight || 1;
  const p = map.project(cam.center);
  const screens = Math.hypot(p.x - w / 2, p.y - h / 2) / Math.max(w, h);
  const dz = Math.abs(cam.zoom - map.getZoom());
  const opts = { center: cam.center, zoom: cam.zoom, bearing: 0, pitch: 0, duration: flightMs(dz, screens), essential: true };
  if (dz < 2 && screens < 6) map.easeTo(opts);
  else map.flyTo(opts);
}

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
  if (b) moveCamera(map, b, padding);
}
