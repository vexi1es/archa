// Deep links: the Map screen's state lives in the URL hash after the route, so a link reopens the same view.
// The grammar (also the `url` of a tour step, NIGHT/tour_contract.md):
//   #/map?area=district:Bostanlyk&years=2021-2025&patch=BOS-2019-0006&layer=loss_v3&pic=2025
//        &cam=70.02,41.55,13.2,60,-20&3d=1&color=cause&compare=0.5
//   area     district:<name> | protected_area:<name> | poly:<lon>,<lat>;<lon>,<lat>;… (a drawn area)
//   years    loss years from–to (or one year)
//   patch    the open site card (the camera frames it unless cam is given)
//   layer    none | an overlay id from /api/meta | forest (follows the picture year)
//   pic      2018 | 2025: the true-colour picture
//   cam      lon,lat,zoom[,pitch[,bearing]]   (the old at=lon,lat,zoom is still read)
//   3d       1 | 0: terrain and hillshade
//   color    year | cause
//   compare  1 or 0–1: before/after swipe, handle position
// Read when meta and the map are ready and again whenever the hash is changed from outside (a pasted link,
// the tour); written back with replaceState, so the history does not fill up.
import { useEffect, useRef } from 'react';
import type * as GeoJSON from 'geojson';
import type { Meta } from '@/api/types';
import { geometryBBox, type BBox } from '@/lib/geo';
import { flyMs, prefersReducedMotion } from '@/lib/motion';
import { CAUSE_ORDER, featureNames, resolveArea } from '@/lib/select';
import { isBasemap, SITE_MAX_ZOOM } from '@/map/layers';
import { useMapStore } from '@/map/mapRef';
import { districtsBBox, FRAME_PADDING, shortMap } from '@/map/view';
import { useView } from '@/map/viewStore';
import { useUi, type ColorBy } from '@/store/ui';
import type { ExportArea } from '@/api/types';

export interface Camera {
  lon: number;
  lat: number;
  zoom: number;
  pitch?: number;
  bearing?: number;
}

export interface Link {
  page: string;
  area: ExportArea | null;
  years: { from: number; to: number } | null;
  patch: string | null;
  layer: string | null; // overlay id, 'none', or null = not in the link
  pic: string | null; // basemap id
  cam: Camera | null;
  d3: boolean | null;
  color: ColorBy | null;
  compare: number | null | undefined; // undefined = not in the link
  sites: boolean | null; // the loss sites layer; null = not in the link (a whole view: shown)
  exportOpen: boolean | null; // export=1 opens the Export dialog
}

export const SITE_PITCH = 58;

/**
 * Camera bearing for a site in 3D: look at the slope's face, not over its back (a slope seen from behind
 * shrinks to a sliver). northness > 0 means the slope faces north, so the camera stands north and looks south.
 */
export function siteBearing(northness: number | null | undefined): number {
  return typeof northness === 'number' && northness < 0 ? -15 : 165;
}

function splitHash(hash: string): { page: string; params: URLSearchParams } {
  const h = hash.replace(/^#\/?/, '');
  const q = h.indexOf('?');
  const page = (q >= 0 ? h.slice(0, q) : h).replace(/\/.*$/, '') || 'map';
  return { page, params: new URLSearchParams(q >= 0 ? h.slice(q + 1) : '') };
}

const onMap = () => splitHash(window.location.hash).page === 'map';

function parsePoly(s: string): GeoJSON.Polygon | null {
  const pts = s
    .split(';')
    .map((p) => p.split(',').map(Number))
    .filter((p) => p.length === 2 && p.every(Number.isFinite) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90);
  if (pts.length < 3) return null;
  const ring = [...pts];
  const [a, b] = [ring[0], ring[ring.length - 1]];
  if (a[0] !== b[0] || a[1] !== b[1]) ring.push([a[0], a[1]]);
  return { type: 'Polygon', coordinates: [ring] };
}

export function parseLink(hash: string, meta: Meta): Link {
  const { page, params: p } = splitHash(hash);
  let area: Link['area'] = null;
  const raw = p.get('area') ?? '';
  const a = /^(district|protected_area):(.+)$/.exec(raw);
  if (a) {
    const type = a[1] as 'district' | 'protected_area';
    const names = featureNames(type === 'district' ? meta.districts : meta.protected_areas);
    if (names.includes(a[2])) area = { type, name: a[2] };
  } else if (raw.startsWith('poly:')) {
    const g = parsePoly(raw.slice(5));
    if (g) area = { type: 'polygon', geometry: g };
  }
  let years: Link['years'] = null;
  const y = /^(\d{4})(?:-(\d{4}))?$/.exec(p.get('years') ?? '');
  if (y) {
    const lo = Math.min(...meta.years.loss);
    const hi = Math.max(...meta.years.loss);
    const from = Math.max(lo, Number(y[1]));
    const to = Math.min(hi, Number(y[2] ?? y[1]));
    if (from <= to) years = { from, to };
  }
  const c = (p.get('cam') ?? p.get('at') ?? '').split(',').filter(Boolean).map(Number);
  const cam: Camera | null =
    c.length >= 3 && c.every(Number.isFinite)
      ? { lon: c[0], lat: c[1], zoom: c[2], pitch: c[3], bearing: c[4] }
      : null;
  const basemaps = meta.layers.filter(isBasemap).map((l) => l.id);
  const picRaw = p.get('pic');
  const pic = picRaw && basemaps.includes(`truecolor_${picRaw}`) ? `truecolor_${picRaw}` : null;
  let layer: string | null = p.get('layer');
  if (layer === 'forest') {
    const yr = (pic ?? 'truecolor_2025').slice(-4);
    layer = meta.layers.some((l) => l.id === `forest_${yr}`) ? `forest_${yr}` : null;
  } else if (layer && layer !== 'none' && !meta.layers.some((l) => l.id === layer && !isBasemap(l))) layer = null;
  const d3 = p.get('3d');
  const col = p.get('color');
  const sitesRaw = p.get('sites');
  const cmp = p.get('compare');
  let compare: Link['compare'] = undefined;
  if (cmp !== null) {
    const v = Number(cmp);
    compare = cmp === '0' || !Number.isFinite(v) ? null : cmp === '1' ? 0.5 : Math.min(0.98, Math.max(0.02, v));
  }
  return {
    page,
    area,
    years,
    patch: p.get('patch') || null,
    layer,
    pic,
    cam,
    d3: d3 === '1' ? true : d3 === '0' ? false : null,
    color: col === 'year' || col === 'cause' ? col : null,
    compare,
    sites: sitesRaw === '0' ? false : sitesRaw === '1' ? true : null,
    exportOpen: p.get('export') === '1' ? true : p.get('export') === '0' ? false : null,
  };
}

/** The moment the link last moved the camera: MapView's own framing (area, selection) stands back meanwhile. */
let linkCameraUntil = 0;
export const linkOwnsCamera = () => performance.now() < linkCameraUntil;
/** The area a link just set: MapView must not frame it again (the link placed the camera). Consumed once. */
let linkArea: ExportArea | null | undefined;
export function consumeLinkArea(area: ExportArea | null): boolean {
  if (linkArea === undefined || linkArea !== area) return false;
  linkArea = undefined;
  return true;
}

function frameBox(meta: Meta, link: Link): BBox | null {
  if (link.patch) {
    const all = useMapStore.getState().patchGeometry?.(link.patch);
    if (all) return geometryBBox(all);
  }
  const r = link.area ? resolveArea(link.area, meta) : null;
  return r?.bbox ?? districtsBBox(meta);
}

/**
 * Applies a parsed link to the stores and the camera. `ms` is the camera flight time (the tour passes its own,
 * so every run takes exactly as long); default the app's usual flight.
 */
export function applyLink(link: Link, meta: Meta, ms = flyMs()): void {
  const ui = useUi.getState();
  const view = useView.getState();
  const map = useMapStore.getState().map;
  linkCameraUntil = performance.now() + ms + 1500;

  if (link.page !== 'map') return;
  // `area` absent means both districts (a tour step must be able to go back to the overview)
  if (JSON.stringify(ui.area) !== JSON.stringify(link.area)) {
    linkArea = link.area;
    ui.setArea(link.area);
  }
  if (link.years && (link.years.from !== ui.period.from || link.years.to !== ui.period.to)) ui.setPeriod(link.years);
  if (link.pic) ui.setBasemap(link.pic);
  if (link.layer) ui.setOverlayOnly(link.layer === 'none' ? null : link.layer);
  if (link.color) ui.setColorBy(link.color);
  if (link.d3 !== null) view.set3d(link.d3);
  if (link.compare !== undefined) view.setCompare(link.compare);
  if (link.sites !== null && link.sites !== ui.showPatches) ui.setShowPatches(link.sites);
  sitesHiddenByLink = link.sites === false;
  if (link.exportOpen !== null && link.exportOpen !== ui.exportOpen) ui.setExportOpen(link.exportOpen);
  if (link.patch !== ui.selectedId) ui.select(link.patch, 'map'); // 'map': the link moves the camera itself

  if (!map) return;
  const d3 = link.d3 ?? view.terrain3d;
  const pitch = link.cam?.pitch ?? (d3 ? SITE_PITCH : 0);
  const bearing =
    link.cam?.bearing ?? (d3 && link.patch ? siteBearing(useMapStore.getState().patchProps?.(link.patch)?.northness) : 0);
  let target: { center: [number, number]; zoom: number } | null = null;
  if (link.cam) target = { center: [link.cam.lon, link.cam.lat], zoom: link.cam.zoom };
  else {
    const b = frameBox(meta, link);
    const cam = b
      ? map.cameraForBounds(
          [
            [b[0], b[1]],
            [b[2], b[3]],
          ],
          {
            // the tour's caption covers the bottom of the map (not of a short one): keep the framed thing above it
            padding: view.touring && !shortMap()
              ? link.patch
                ? { top: 90, right: 90, bottom: 170, left: 90 }
                : { ...FRAME_PADDING, bottom: FRAME_PADDING.bottom + 110 }
              : link.patch
                ? 110
                : FRAME_PADDING,
            maxZoom: link.patch ? (d3 ? SITE_MAX_ZOOM - 0.3 : SITE_MAX_ZOOM) : 13,
            pitch,
            bearing,
          },
        )
      : null;
    if (cam?.center && typeof cam.zoom === 'number') {
      const c = cam.center as { lng: number; lat: number };
      target = { center: [c.lng, c.lat], zoom: cam.zoom };
    }
  }
  if (!target) return;
  const opts = { ...target, pitch, bearing, essential: true };
  if (ms === 0 && view.touring && !prefersReducedMotion()) {
    // a tour step that only swaps a layer keeps the previous step's view (fly_ms 0): hold the camera where that
    // step's slow drift left it. Jumping back to the link's zoom undid the drift (0.04–0.12 zoom) in one frame,
    // a visible jolt at every layer swap
    const c = map.project(target.center);
    const w = map.getCanvas().clientWidth || 1;
    const h = map.getCanvas().clientHeight || 1;
    const sameView =
      Math.hypot(c.x - w / 2, c.y - h / 2) < 24 &&
      Math.abs(map.getZoom() - target.zoom) < 0.35 &&
      Math.abs(map.getPitch() - pitch) < 1 &&
      Math.abs(map.getBearing() - bearing) < 1;
    if (sameView) return;
  }
  if (ms <= 0) map.jumpTo(opts);
  else map.flyTo({ ...opts, duration: ms, curve: 1.3 });
}

let lastWritten = '';

function round(x: number, d: number) {
  return Number(x.toFixed(d));
}

export function currentHash(): string {
  const s = useUi.getState();
  const v = useView.getState();
  const map = useMapStore.getState().map;
  const p = new URLSearchParams();
  if (s.area && (s.area.type === 'district' || s.area.type === 'protected_area')) p.set('area', `${s.area.type}:${s.area.name}`);
  else if (s.area?.type === 'polygon' && s.area.geometry.coordinates[0].length <= 60) {
    p.set('area', `poly:${s.area.geometry.coordinates[0].slice(0, -1).map((c) => `${round(c[0], 5)},${round(c[1], 5)}`).join(';')}`);
  }
  p.set('years', s.period.from === s.period.to ? String(s.period.from) : `${s.period.from}-${s.period.to}`);
  if (s.selectedId) p.set('patch', s.selectedId);
  const overlay = Object.entries(s.overlays).find(([, on]) => on)?.[0];
  p.set('layer', overlay ?? 'none');
  if (s.basemap) p.set('pic', s.basemap.slice(-4));
  if (s.colorBy !== 'year') p.set('color', s.colorBy);
  if (v.terrain3d) p.set('3d', '1');
  if (v.compare !== null) p.set('compare', String(round(v.compare, 2)));
  if (!s.showPatches) p.set('sites', '0');
  if (map) {
    const c = map.getCenter();
    const cam = [c.lng.toFixed(4), c.lat.toFixed(4), map.getZoom().toFixed(1)];
    if (map.getPitch() > 0.5 || Math.abs(map.getBearing()) > 0.5) cam.push(map.getPitch().toFixed(0), map.getBearing().toFixed(0));
    p.set('cam', cam.join(','));
  }
  return `#/map?${p.toString().replace(/%3A/g, ':').replace(/%2C/g, ',').replace(/%3B/g, ';')}`;
}

let writtenSite: string | null = null;
/** sites=0 came from a link: the next change a person makes (layer, picture, area, years) shows the sites again */
let sitesHiddenByLink = false;
function write(): void {
  if (!onMap() || useView.getState().touring) return;
  const hash = currentHash();
  lastWritten = hash;
  const site = useUi.getState().selectedId;
  // opening a card is a step of its own in the history: Back closes it instead of leaving the app
  const push = !!site && site !== writtenSite && !writtenSite;
  writtenSite = site;
  if (window.location.hash !== hash) window.history[push ? 'pushState' : 'replaceState'](null, '', hash);
}

/** Go to a link from code (the tour): the hash changes (so the route follows) and the link is applied at once. */
export function goToLink(url: string, meta: Meta, ms: number): void {
  const hash = url.startsWith('#') ? url : `#${url}`;
  lastWritten = hash;
  if (window.location.hash !== hash) window.location.hash = hash;
  const link = parseLink(hash, meta);
  // a tour step is a whole view: what it does not say is the default, so nothing leaks in from the step before
  if (link.page === 'map') {
    link.layer ??= 'none';
    link.pic ??= meta.layers.some((l) => l.id === 'truecolor_2025') ? 'truecolor_2025' : null;
    link.d3 ??= false;
    link.color ??= 'year';
    if (link.compare === undefined) link.compare = null;
    link.sites ??= true;
    link.exportOpen ??= false;
    // every piece of state a step depends on is set: no filter leaks in from an earlier step
    link.years ??= { from: Math.min(...meta.years.loss), to: Math.max(...meta.years.loss) };
    useUi.getState().setCauses([...CAUSE_ORDER]);
  }
  applyLink(link, meta, ms);
}

/** Applies the link once (after meta and the period default), re-reads a hash edited by hand, keeps the URL in step. */
export function usePermalink(meta: Meta | undefined): void {
  const applied = useRef(false);
  const ready = useMapStore((s) => s.ready);
  const metaRef = useRef(meta);
  metaRef.current = meta;

  useEffect(() => {
    if (!meta || !ready || applied.current) return;
    applied.current = true;
    const hash = window.location.hash;
    if (!/\?/.test(hash)) return; // a bare #/map keeps the default framing
    const link = parseLink(hash, meta);
    // after the area's own framing; a site link waits (up to ~6 s) for the sites to arrive, to frame the site
    let tries = 0;
    const go = () => {
      const geom = useMapStore.getState().patchGeometry;
      if (link.patch && !link.cam && !geom?.(link.patch) && tries++ < 40) return void setTimeout(go, 150);
      applyLink(link, meta, 0);
    };
    setTimeout(go, 0);
  }, [meta, ready]);

  useEffect(() => {
    if (!ready) return;
    let t = 0;
    const later = () => {
      window.clearTimeout(t);
      t = window.setTimeout(write, 250);
    };
    const onHash = () => {
      const m = metaRef.current;
      const h = window.location.hash;
      if (m && onMap() && h !== lastWritten && h.includes('?')) {
        lastWritten = h;
        const link = parseLink(h, m);
        // a link is a whole view: one without 3d or compare turns them off (no 3D or swipe leaking in)
        link.d3 ??= false;
        if (link.compare === undefined) link.compare = null;
        link.sites ??= true;
        applyLink(link, m);
      }
      later();
    };
    const unsubUi = useUi.subscribe((s, p) => {
      if (
        sitesHiddenByLink &&
        !useView.getState().touring &&
        !s.showPatches &&
        (s.overlays !== p.overlays || s.basemap !== p.basemap || s.area !== p.area || s.period !== p.period) &&
        !linkOwnsCamera()
      ) {
        sitesHiddenByLink = false;
        useUi.getState().setShowPatches(true);
      }
      if (
        s.area !== p.area ||
        s.period !== p.period ||
        s.selectedId !== p.selectedId ||
        s.overlays !== p.overlays ||
        s.basemap !== p.basemap ||
        s.colorBy !== p.colorBy ||
        s.showPatches !== p.showPatches
      )
        later();
    });
    const unsubView = useView.subscribe((s, p) => {
      if (s.terrain3d !== p.terrain3d || s.compare !== p.compare || s.touring !== p.touring) later();
    });
    const map = useMapStore.getState().map;
    map?.on('moveend', later);
    window.addEventListener('hashchange', onHash);
    return () => {
      window.clearTimeout(t);
      unsubUi();
      unsubView();
      map?.off('moveend', later);
      window.removeEventListener('hashchange', onHash);
    };
  }, [ready]);
}
