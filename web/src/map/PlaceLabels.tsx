// Place names for orientation: towns, reservoirs, villages and peaks inside the two districts, from the OSM
// snapshot the repository ships (/api/places), so they work offline. Drawn as small HTML labels (MapLibre text
// would need glyph files from the internet); in 3D they sit on the terrain. Which ones show depends on the zoom.
// Fewer, cleaner names (critic CR-36):
// - each name is cleaned once: one Latin name per place (OSM "local - Latin" pairs keep the plain Latin part),
//   typos fixed; climbers' nicknames and names with digits ("V2", "2000 years of Tashkent") are dropped;
// - a rank decides the zoom a place is named from: the major towns and reservoirs at the overview (team list),
//   the well-known peaks and larger villages at the district view, the rest only close in;
// - names never collide: they are placed in rank order and skip any spot a placed name already holds;
// - no name covers the selected site (its box plus a margin stays clear).
import { useEffect, useRef } from 'react';
import { Marker, type FilterSpecification, type Map as MlMap } from 'maplibre-gl';
import { useQuery } from '@tanstack/react-query';
import type * as GeoJSON from 'geojson';
import { useMapInstance } from '@/map/mapRef';
import { useUi } from '@/store/ui';
import './places.css';

type Kind = 'town' | 'village' | 'peak' | 'reservoir';
type Place = { name: string; kind: Kind; ele?: number };

/** the zoom from which each kind is named */
const MIN_ZOOM: Record<Kind, number> = { town: 7, reservoir: 10, village: 11, peak: 11.6 };
/** Named first and from z7 (orientation at the overview); the rest by kind, small reservoirs from z10. */
const MAJOR = [/charvak/i, /chimgan/i, /gazalkent/i, /pskem/i];
/** well-known peaks and the larger villages: named from the district view, before the rest */
const MAJOR_PEAKS = new Set(['Greater Chimgan', 'Beshtor', 'Adelung Peak', 'Chatangat', 'Shaukartau', 'Guralash', 'Tokalichuka']);
const MAJOR_VILLAGES = new Set(['Khumsan', 'Brichmulla', 'Bagistan', 'Sijjak', 'Nanay', 'Pskem', 'Khojikent', 'Yusuphana', 'Duaba', 'Uruklisay']);

/** OSM names that need a hand: mixed scripts, Russian genitive forms, two summits of one mountain */
const RENAME: Record<string, string> = {
  'Çatır-Döbö çokusu - Chatirtepa togʻi': 'Chatirtepa',
  'Aqtaş - Aktaş': 'Aktash',
  'Amira Timura, zapadniy': 'Amir Timur',
  'Amira Timura, vostochniy': 'Amir Timur',
  'Pik Adelunga': 'Adelung Peak',
};

/** climbers' nicknames and other names that do not help an inspector find the way (lower case) */
const JUNK = new Set([
  'penguin peak',
  'diplomat',
  'pik ekstremalnix turistov',
  'pik tyulen',
  'pik oxotnichiy',
  'chertov palets',
  'chernyy prints',
  'krasavets',
  'zamok',
  'dikobraz',
  'jandarm',
  'kichkina',
]);

const nonLatin = (s: string) => [...s].filter((c) => c > '\u007f').length;

/** One clean Latin name, or null when the place is not worth a label. */
function cleanName(raw: string, kind: Kind): string | null {
  let n = (RENAME[raw] ?? raw).trim();
  // "local - Latin" pairs: keep the part with the fewest letters outside plain Latin
  if (n.includes(' - ')) n = n.split(' - ').map((s) => s.trim()).sort((a, b) => nonLatin(a) - nonLatin(b))[0];
  n = n.replace(/\s+(togʻi|tog'i|çokusu|chokusu)$/i, '').replace(/Reservior/g, 'Reservoir');
  if (!n || /\d/.test(n) || JUNK.has(n.toLowerCase())) return null;
  if (kind === 'reservoir' && !/reservoir/i.test(n)) n = `${n} Reservoir`;
  return n;
}

/** rank (lower wins a collision) and the zoom from which the place is named */
function rankOf(kind: Kind, name: string, ele: number | undefined): { rank: number; minZoom: number } {
  const major = kind === 'town' || kind === 'reservoir' ? MAJOR.findIndex((r) => r.test(name)) : -1;
  if (major >= 0) return { rank: major, minZoom: 7 };
  const byHeight = (5000 - (ele ?? 0)) / 10000; // higher peaks first within a rank
  if (kind === 'town') return { rank: 10, minZoom: MIN_ZOOM.town };
  if (kind === 'peak' && MAJOR_PEAKS.has(name)) return { rank: 20 + byHeight, minZoom: 9 };
  if (kind === 'village' && MAJOR_VILLAGES.has(name)) return { rank: 21, minZoom: 9.6 };
  if (kind === 'reservoir') return { rank: 22, minZoom: MIN_ZOOM.reservoir };
  if (kind === 'peak' && (ele ?? 0) >= 3000) return { rank: 30 + byHeight, minZoom: 10.6 };
  if (kind === 'village') return { rank: 40, minZoom: MIN_ZOOM.village };
  return { rank: 50 + byHeight, minZoom: ele ? MIN_ZOOM.peak : 12.4 }; // peaks without a height only close in
}

type Label = { m: Marker; el: HTMLElement; rank: number; minZoom: number; left: boolean; w: number; h: number };
type Box = [number, number, number, number]; // x0 y0 x1 y1

/** room kept between two names, px */
const GAP_X = 8;
const GAP_Y = 3;
/** margin kept clear around the selected site, px (covers its zoomed-out ring too) */
const SITE_MARGIN = 22;
/** a peak's mark is 10 px wide and sits on the summit */
const MARK_HALF = 5;

const overlaps = (a: Box, b: Box) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

/** the map chrome over the map card (tabs, notes, legend, rail, caption, scale): names never slip under it */
const CHROME =
  '[data-map-legend], [data-map-caption], [data-map-coords], #map-notes > *, button, [role="radiogroup"], .maplibregl-ctrl-scale, .maplibregl-ctrl-attrib';

function chromeBoxes(map: MlMap): Box[] {
  const cont = map.getContainer();
  const card = cont.parentElement;
  if (!card) return [];
  const o = cont.getBoundingClientRect();
  const out: Box[] = [];
  for (const el of card.querySelectorAll<HTMLElement>(CHROME)) {
    if (el.closest('.archa-place-box') || el.closest('.maplibregl-marker')) continue;
    const r = el.getBoundingClientRect();
    if (r.width && r.height) out.push([r.left - o.left - 4, r.top - o.top - 4, r.right - o.left + 4, r.bottom - o.top + 4]);
  }
  return out;
}

/** the selected site's lon/lat box from the map's own sources (its polygon; the centroid when that is not loaded) */
function siteBounds(map: MlMap, id: string): { box: Box; exact: boolean } | null {
  const filter = ['==', ['get', 'id'], id] as unknown as FilterSpecification;
  const b: Box = [Infinity, Infinity, -Infinity, -Infinity];
  const add = (c: GeoJSON.Position) => {
    b[0] = Math.min(b[0], c[0]);
    b[1] = Math.min(b[1], c[1]);
    b[2] = Math.max(b[2], c[0]);
    b[3] = Math.max(b[3], c[1]);
  };
  const walk = (g: GeoJSON.Geometry) => {
    if (g.type === 'Point') add(g.coordinates);
    else if (g.type === 'Polygon') g.coordinates.forEach((r) => r.forEach(add));
    else if (g.type === 'MultiPolygon') g.coordinates.forEach((p) => p.forEach((r) => r.forEach(add)));
  };
  let exact = false;
  try {
    if (map.getSource('patches')) {
      for (const f of map.querySourceFeatures('patches', { filter })) walk(f.geometry);
      exact = Number.isFinite(b[0]);
    }
    if (!exact && map.getSource('patch-points')) for (const f of map.querySourceFeatures('patch-points', { filter })) walk(f.geometry);
  } catch {
    return null; // the style is being rebuilt: look again on the next frame
  }
  return Number.isFinite(b[0]) ? { box: b, exact } : null;
}

export function PlaceLabels() {
  const map = useMapInstance();
  const selectedId = useUi((s) => s.selectedId);
  const selRef = useRef<string | null>(selectedId);
  const kickRef = useRef<() => void>(() => {});
  const q = useQuery({
    queryKey: ['places'],
    queryFn: async () => {
      const r = await fetch('/api/places');
      if (!r.ok) return null;
      return (await r.json()) as GeoJSON.FeatureCollection<GeoJSON.Point, Place>;
    },
    staleTime: Infinity,
    retry: false,
  });

  // a new selection re-places the names at once (a click on the map keeps the camera still)
  useEffect(() => {
    selRef.current = selectedId;
    kickRef.current();
  }, [selectedId]);

  useEffect(() => {
    if (!map || !q.data?.features.length) return;
    // one label per place: the same kind and name within ~2 km is one place (a reservoir can come as several OSM
    // objects; the two summits of Amir Timur are one mountain); namesakes far apart keep both labels
    const kept: { kind: Kind; name: string; lng: number; lat: number }[] = [];
    const labels: Label[] = [];
    for (const f of q.data.features) {
      const p = f.properties;
      const name = cleanName(p.name ?? '', p.kind);
      if (!name) continue;
      const [lng, lat] = f.geometry.coordinates as [number, number];
      if (kept.some((k) => k.kind === p.kind && k.name === name && Math.abs(k.lng - lng) < 0.025 && Math.abs(k.lat - lat) < 0.02)) continue;
      kept.push({ kind: p.kind, name, lng, lat });
      // MapLibre sets the marker element's own opacity (terrain occlusion), so the label fades on a child
      const box = document.createElement('div');
      box.className = 'archa-place-box';
      box.setAttribute('aria-hidden', 'true');
      const el = document.createElement('span');
      el.className = `archa-place archa-place-${p.kind}`;
      const left = p.kind === 'peak';
      if (left) {
        const mark = document.createElement('span');
        mark.className = 'archa-place-mark';
        mark.textContent = '▲';
        el.append(mark, name);
        if (p.ele) {
          const ele = document.createElement('span');
          ele.className = 'archa-place-ele';
          ele.textContent = `${p.ele.toLocaleString('en-US')} m`;
          el.append(ele);
        }
      } else el.textContent = name;
      box.appendChild(el);
      const m = new Marker({ element: box, anchor: left ? 'left' : 'center', offset: left ? [-MARK_HALF, 0] : [0, 0] })
        .setLngLat([lng, lat])
        .addTo(map);
      labels.push({ m, el, left, w: 0, h: 0, ...rankOf(p.kind, name, p.ele) });
    }
    labels.sort((a, b) => a.rank - b.rank); // lower rank wins a collision

    // a label's size does not change with the camera: measure once, again when the web font is in
    const measure = () => {
      for (const l of labels) {
        l.w = l.el.offsetWidth || 60;
        l.h = l.el.offsetHeight || 16;
      }
    };
    measure();

    let site: { id: string; box: Box; exact: boolean } | null = null;
    let chrome: Box[] = [];
    let chromeAt = 0;
    let raf = 0;
    let dead = false;
    // by zoom; in 3D also not near the horizon (far labels pile up there) nor under the map's top controls.
    // One placement per frame, and a pending one is never cancelled: a camera that moves every frame (a flight,
    // the tour's slow zoom drift) would otherwise starve it and leave stale names piled up (pitch APP_ISSUES #5)
    const update = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        if (dead) return;
        // the chrome does not move with the camera: read it at most every 300 ms
        const now = performance.now();
        if (now - chromeAt > 300) {
          chrome = chromeBoxes(map);
          chromeAt = now;
        }
        const z = map.getZoom();
        const pitched = map.getPitch() > 25;
        const cont = map.getContainer();
        const W = cont.clientWidth;
        const H = cont.clientHeight;
        const top = pitched ? Math.max(70, H * 0.22) : 56;

        const id = selRef.current;
        if (!id) site = null;
        else if (!site || site.id !== id || !site.exact) {
          const b = siteBounds(map, id);
          site = b ? { id, ...b } : null;
        }
        let clear: Box | null = null;
        if (site) {
          const [w, s, e, n] = site.box;
          const pts = [map.project([w, s]), map.project([e, s]), map.project([e, n]), map.project([w, n])];
          const xs = pts.map((p) => p.x);
          const ys = pts.map((p) => p.y);
          clear = [Math.min(...xs) - SITE_MARGIN, Math.min(...ys) - SITE_MARGIN, Math.max(...xs) + SITE_MARGIN, Math.max(...ys) + SITE_MARGIN];
        }

        const placed: Box[] = [];
        for (const l of labels) {
          let on = z >= l.minZoom;
          if (on) {
            const pt = map.project(l.m.getLngLat());
            const x0 = l.left ? pt.x - MARK_HALF : pt.x - l.w / 2;
            const b: Box = [x0, pt.y - l.h / 2, x0 + l.w, pt.y + l.h / 2];
            // whole names only (the card's rounded edge cuts the rest), never under the chrome
            on = pt.y > top && b[0] >= 8 && b[2] <= W - 8 && b[1] >= 8 && b[3] <= H - 8;
            if (on && clear && overlaps(b, clear)) on = false;
            if (on && chrome.some((o) => overlaps(b, o))) on = false;
            if (on) {
              const r: Box = [b[0] - GAP_X, b[1] - GAP_Y, b[2] + GAP_X, b[3] + GAP_Y];
              on = !placed.some((o) => overlaps(r, o));
              if (on) placed.push(b);
            }
          }
          if (on !== l.el.classList.contains('is-shown')) l.el.classList.toggle('is-shown', on);
        }
      });
    };
    kickRef.current = update;
    update();
    void document.fonts?.ready.then(() => {
      if (dead) return;
      measure();
      update();
    });
    map.on('move', update);
    map.on('moveend', update);
    map.on('idle', update); // the selected site's polygon arrives with its tiles
    return () => {
      dead = true;
      cancelAnimationFrame(raf);
      kickRef.current = () => {};
      map.off('move', update);
      map.off('moveend', update);
      map.off('idle', update);
      for (const l of labels) l.m.remove();
    };
  }, [map, q.data]);

  return null;
}
