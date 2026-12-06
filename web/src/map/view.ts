// Camera helpers shared by the map controls and the area menu.
import type { Map as MlMap } from 'maplibre-gl';
import type { ExportArea, Meta } from '@/api/types';
import { geometryBBox, type BBox } from '@/lib/geo';
import { flightMs } from '@/lib/motion';
import { resolveArea } from '@/lib/select';

/** Room for the map chrome when framing an area: tabs on top, buttons on the right, caption and legend below. */
export const FRAME_PADDING = { top: 64, right: 64, bottom: 52, left: 32 };

/** A short map (under 560 px tall, 1024 px wide or more: a laptop window, 391 px at 1920×1080 with 125 % scaling, 518
 *  in full screen). The tour caption sits under it then, not over its bottom (TourPlayer), so a tour step frames its
 *  target with the usual room. */
export function shortMap(): boolean {
  const r = document.querySelector('section[aria-label="Map and layers"]')?.getBoundingClientRect();
  return !!r && r.height > 200 && r.height < 560 && window.innerWidth >= 1024;
}

type Padding = { top: number; right: number; bottom: number; left: number };

/** Room around one site or a drawn area (critic CR-10): tabs and notes on top, the tool rail on the right, the
 *  caption below, and the legend (bottom right, `[data-map-legend]`) measured at move time. The legend is cleared
 *  from below or from the right, whichever leaves the target more room; not on screen (hidden while drawing,
 *  not mounted yet) → 120 px at the bottom, where it comes back. */
export function patchPadding(map: MlMap): Padding {
  const frame = map.getContainer().getBoundingClientRect();
  const el = document.querySelector('[data-map-legend]') ?? document.querySelector('section[aria-label="Legend"]');
  const legend = el?.getBoundingClientRect();
  const top = 72;
  const left = 48;
  let right = 64;
  let bottom = 120;
  if (legend && legend.width > 0 && legend.height > 0) {
    const below = Math.round(frame.bottom - legend.top + 16);
    const beside = Math.round(frame.right - legend.left + 16);
    const roomBelow = (frame.width - left - right) * (frame.height - top - below);
    const roomBeside = (frame.width - left - beside) * (frame.height - top - 60);
    if (roomBeside > roomBelow) {
      right = Math.max(right, beside);
      bottom = 60;
    } else bottom = Math.max(60, below);
  }
  // never more padding than the frame has room for (cameraForBounds would give up and the camera stay put)
  right = Math.min(right, Math.max(64, frame.width - left - 80));
  bottom = Math.min(bottom, Math.max(60, frame.height - top - 80));
  return { top, right, bottom, left };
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

/** False once the map was removed (page unmount, HMR): its style is gone and every style call would throw. */
export const mapAlive = (map: MlMap): boolean => !!(map as unknown as { style?: unknown }).style;

/**
 * Runs a style edit (addSource, addLayer …) now or, if MapLibre is rebuilding its style ("Style is not done
 * loading": a worker restart, a lost WebGL context), once the style is usable again, so a late edit can never
 * throw out of an effect and blank the app. Gives up quietly after a few tries or when the map is gone.
 */
export function whenStyleReady(map: MlMap, edit: () => void, tries = 3): void {
  try {
    edit();
  } catch (e) {
    if (tries <= 0 || !mapAlive(map)) {
      console.warn('[archa] map style edit skipped', e);
      return;
    }
    const retry = () => {
      map.off('style.load', retry);
      map.off('idle', retry);
      whenStyleReady(map, edit, tries - 1);
    };
    map.on('style.load', retry);
    map.on('idle', retry);
  }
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
