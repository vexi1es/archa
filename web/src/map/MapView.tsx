// Main map (brief §3.1, §4). Raster layers come from meta.layers (never hard-coded).
// Patches are a GeoJSON source fed by useSelection(), so the map, the Loss sites list,
// the headline and the export counter always show the same patches.
// Drawn the deck way: patches filled by year (or cause) with a thin ink edge; the selected one filled Signal Lime
// with the deck's dashed ink outline; the area outside the chosen one veiled in ivory. Controls and legend live
// in components/mapscreen/MapChrome.tsx; the empty message portals into its note stack ([data-map-notes]).
// The 2018 ↔ 2025 pictures cross-fade (200 ms); a deep link's camera wins over the area framing (see the rAF guards).
import { Component, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { SearchX } from 'lucide-react';
import {
  AttributionControl,
  Map as MlMap,
  ScaleControl,
  type ExpressionSpecification,
  type FilterSpecification,
  type GeoJSONSource,
  type LayerSpecification,
  type StyleSpecification,
} from 'maplibre-gl';
import type * as GeoJSON from 'geojson';
import { AnimatePresence, motion } from 'motion/react';
import { useMeta } from '@/api/client';
import type { Meta, PatchFeature } from '@/api/types';
import { ErrorState } from '@/components/States';
import { BRAND, CAUSES, CAUSE_GROUPS, yearPalette } from '@/lib/colors';
import { causeShort } from '@/lib/plainWords';
import { formatArea } from '@/lib/format';
import { geometryBBox, polygonCentroid, type AreaGeometry, type BBox } from '@/lib/geo';
import { DUR, EASE_EXIT, EASE_OUT, flyMs, prefersReducedMotion } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { emptyReason } from '@/lib/reasons';
import { resolveArea } from '@/lib/select';
import { DEFAULT_LOSS_YEARS, useSelection } from '@/lib/useSelection';
import { consumeLinkArea, linkOwnsCamera, siteBearing, SITE_PITCH } from '@/lib/permalink';
import { useView } from '@/map/viewStore';
import { useTerrain } from '@/map/terrain';
import { MissingTiles } from '@/map/MissingTiles';
import { CompareSwipe } from '@/map/CompareSwipe';
import { ValidationPoints } from '@/map/ValidationPoints';
import { AlertsChip } from '@/map/AlertsChip';
import { PlaceLabels } from '@/map/PlaceLabels';
import { DistrictJump } from '@/map/DistrictJump';
import { defaultBasemap, isBasemap, overlayOpacity, rasterSource, SITE_MAX_ZOOM } from '@/map/layers';
import { useMapNotesNode, useMapStore } from '@/map/mapRef';
import { districtsBBox, FRAME_PADDING, mapAlive, moveCamera, patchPadding, whenStyleReady } from '@/map/view';
import { useUi, type ColorBy } from '@/store/ui';

const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };
const BASE_STYLE: StyleSpecification = {
  version: 8,
  sources: {},
  layers: [{ id: 'bg', type: 'background', paint: { 'background-color': BRAND.sage } }],
};
const PATCH_LAYERS = [
  'patches-fill',
  'patches-line',
  'patches-hover',
  'patches-selected-fill',
  'patches-selected-casing',
  'patches-selected',
  'points',
  'points-selected',
];
const SELECTED_LAYERS = ['patches-selected-fill', 'patches-selected-casing', 'patches-selected', 'points-selected'];
const HIT_LAYERS = ['patches-fill', 'points'];
/** A mid earth tone near the mean of the summer pictures. */
const GROUND = '#7a6a55';
/** The funnel's three masks: baseline NDVI drop, v2 candidates, the v3 loss map. */
const FUNNEL_MASKS = ['loss_2018_2025', 'loss_improved', 'loss_v3'];

type Ex = ExpressionSpecification;
type Num = number | Ex;
const mul = (a: Num, f: Num): Num => (f === 1 ? a : a === 1 ? f : (['*', a, f] as Ex));
const inPeriod = (p: { from: number; to: number }): Ex => ['all', ['>=', ['get', 'year'], p.from], ['<=', ['get', 'year'], p.to]];
const sqrtArea: Ex = ['sqrt', ['max', ['to-number', ['get', 'area'], 0.1], 0.01]];

/**
 * Opacity and size of the sites. `f` is each site's visibility (1 shown, 0 hidden, in between while the period
 * changes: sites fade in and out instead of popping); `grow` scales the markers of sites that are appearing.
 */
function sitePaint(f: Num, grow: Num = 1): Record<string, Record<string, unknown>> {
  return {
    'patches-fill': { 'fill-opacity': fillOpacity(f) },
    'patches-line': { 'line-opacity': mul(0.4, f) },
    points: {
      // markers in proportion to the site's area (radius ∝ √area), so big sites read first
      'circle-radius': [
        'interpolate', ['linear'], ['zoom'],
        7, mul(['+', 2.4, ['*', 1.9, sqrtArea], hovered(1.6, 0)], grow),
        12, mul(['+', 4.2, ['*', 3.4, sqrtArea], hovered(2, 0)], grow),
      ],
      'circle-opacity': ['interpolate', ['linear'], ['zoom'], 12.5, f, 13.8, 0],
      'circle-stroke-opacity': ['interpolate', ['linear'], ['zoom'], 12.5, f, 13.8, 0],
    },
  };
}

function applyPaint(map: MlMap, paint: Record<string, Record<string, unknown>>) {
  if (!mapAlive(map)) return; // a cleanup after the map was removed (unmount, HMR)
  for (const [layer, props] of Object.entries(paint)) {
    if (!map.getLayer(layer)) continue;
    for (const [k, v] of Object.entries(props)) map.setPaintProperty(layer, k as never, v as never);
  }
}

function colorExpr(colorBy: ColorBy, years: Record<number, string>): ExpressionSpecification {
  if (colorBy === 'cause') {
    // by cause_group (construction apart from other clearing); the task class when a file has no group
    return [
      'match',
      ['coalesce', ['get', 'cause_group'], ['get', 'presumed_cause']],
      'construction',
      CAUSE_GROUPS.construction.color,
      'other_human_clearing',
      CAUSE_GROUPS.other_human_clearing.color,
      'logging',
      CAUSES.logging.color,
      'fire',
      CAUSE_GROUPS.fire.color,
      'natural_degradation',
      CAUSE_GROUPS.natural_degradation.color,
      BRAND.satellite,
    ];
  }
  const pairs = Object.entries(years).flatMap(([y, c]) => [Number(y), c]);
  return ['match', ['get', 'year'], ...pairs, BRAND.satellite] as unknown as ExpressionSpecification;
}

const hovered = (on: number | string, off: number | string) =>
  ['case', ['boolean', ['feature-state', 'hover'], false], on, off] as unknown as ExpressionSpecification;

/** The selected patch gets no year/cause fill: its lime fill is a layer of its own (patches-selected-fill). */
const unlessSelected = (v: Num) =>
  ['case', ['boolean', ['feature-state', 'selected'], false], 0, v] as unknown as ExpressionSpecification;

/** Year (or cause) fill: strong on the overview, lighter close in so the picture under the site shows through
 *  (the 1 px edge is faint, so the fill carries the site). `f` is the period visibility (sitePaint). */
const fillOpacity = (f: Num = 1): Ex =>
  [
    'interpolate', ['linear'], ['zoom'],
    10, unlessSelected(mul(hovered(0.7, 0.45), f)),
    13, unlessSelected(mul(hovered(0.85, 0.62), f)),
    14, unlessSelected(mul(hovered(0.55, 0.38), f)),
    15, unlessSelected(mul(hovered(0.4, 0.22), f)),
  ] as unknown as Ex;

function signedArea(ring: GeoJSON.Position[]): number {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  return a / 2;
}

/** World polygon with the area cut out: veils everything outside the chosen area. */
function invertedPolygon(g: AreaGeometry): GeoJSON.Polygon {
  const world: GeoJSON.Position[] = [
    [-180, -85],
    [180, -85],
    [180, 85],
    [-180, 85],
    [-180, -85],
  ];
  const outers = g.type === 'Polygon' ? [g.coordinates[0]] : g.coordinates.map((p) => p[0]);
  const holes = outers.map((r) => (signedArea(r) > 0 ? [...r].reverse() : r));
  return { type: 'Polygon', coordinates: [world, ...holes] };
}

function addStaticLayers(map: MlMap, meta: Meta, color: ExpressionSpecification) {
  const basemaps = meta.layers.filter(isBasemap);
  const overlays = meta.layers.filter((l) => !isBasemap(l));
  for (const l of [...basemaps, ...overlays]) {
    const id = `r-${l.id}`;
    if (map.getSource(id)) continue;
    map.addSource(id, rasterSource(l)); // the layer's own tileSize, zoom range and bounds
    map.addLayer({
      id,
      type: 'raster',
      source: id,
      layout: { visibility: 'none' },
      paint: {
        'raster-opacity': isBasemap(l) ? 1 : overlayOpacity(l.id),
        // pictures and the NDVI change are continuous: smooth; masks keep their 10 m pixels
        'raster-resampling': isBasemap(l) || l.id.startsWith('dndvi') ? 'linear' : 'nearest',
        'raster-fade-duration': 200,
      },
    });
  }

  if (!map.getSource('protected')) {
    map.addSource('protected', { type: 'geojson', data: meta.protected_areas });
    map.addLayer({
      id: 'protected-fill',
      type: 'fill',
      source: 'protected',
      paint: { 'fill-color': BRAND.deepForest, 'fill-opacity': 0.12 },
    });
    map.addLayer({
      id: 'protected-casing',
      type: 'line',
      source: 'protected',
      paint: { 'line-color': BRAND.ink, 'line-width': 3, 'line-opacity': 0.25 },
    });
    map.addLayer({
      id: 'protected-line',
      type: 'line',
      source: 'protected',
      paint: { 'line-color': BRAND.ivory, 'line-width': 1.3, 'line-opacity': 0.95, 'line-dasharray': [2.5, 2] },
    });
  }
  if (!map.getSource('districts-ground')) map.addSource('districts-ground', { type: 'geojson', data: meta.districts });
  if (!map.getLayer('district-ground')) {
    // earth-coloured ground under the pictures inside the districts: a hole in a composite (no clear summer view)
    // reads as shade, not as a pale block
    map.addLayer(
      { id: 'district-ground', type: 'fill', source: 'districts-ground', paint: { 'fill-color': GROUND, 'fill-opacity': 1 } },
      map.getStyle().layers.find((l) => l.type === 'raster')?.id,
    );
  }
  if (!map.getSource('outside')) {
    // the world outside the two districts, dimmed: the districts read as lit islands on the relief
    const holes = meta.districts.features.flatMap((f) =>
      !f.geometry ? [] : f.geometry.type === 'Polygon' ? [f.geometry.coordinates[0]] : f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates.map((p) => p[0]) : [],
    );
    map.addSource('outside', {
      type: 'geojson',
      data: {
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'Polygon',
          coordinates: [
            [[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]],
            ...holes.map((r) => (signedArea(r) > 0 ? [...r].reverse() : r)),
          ],
        },
      },
    });
    map.addLayer(
      { id: 'outside-dim', type: 'fill', source: 'outside', paint: { 'fill-color': BRAND.ink, 'fill-opacity': 0.28 } },
      map.getLayer('protected-fill') ? 'protected-fill' : undefined,
    );
  }
  if (!map.getSource('districts')) {
    map.addSource('districts', { type: 'geojson', data: meta.districts });
    map.addLayer({
      id: 'districts-casing',
      type: 'line',
      source: 'districts',
      paint: { 'line-color': BRAND.ink, 'line-width': 4, 'line-opacity': 0.3 },
    });
    map.addLayer({
      id: 'districts-line',
      type: 'line',
      source: 'districts',
      paint: { 'line-color': BRAND.ivory, 'line-width': 1.5, 'line-opacity': 0.95 },
    });
  }
  if (!map.getSource('area')) {
    map.addSource('area', { type: 'geojson', data: EMPTY });
    map.addLayer({
      id: 'area-mask',
      type: 'fill',
      source: 'area',
      filter: ['==', ['get', 'role'], 'mask'],
      paint: { 'fill-color': BRAND.ivory, 'fill-opacity': 0.62 },
    });
    map.addLayer({
      id: 'area-casing',
      type: 'line',
      source: 'area',
      filter: ['==', ['get', 'role'], 'outline'],
      paint: { 'line-color': BRAND.ivory, 'line-width': 5, 'line-opacity': 0.9 },
    });
    map.addLayer({
      id: 'area-line',
      type: 'line',
      source: 'area',
      filter: ['==', ['get', 'role'], 'outline'],
      paint: { 'line-color': BRAND.ink, 'line-width': 2, 'line-dasharray': [3, 2] },
    });
  }
  if (!map.getSource('patches')) {
    map.addSource('patches', { type: 'geojson', data: EMPTY, promoteId: 'id' });
    map.addSource('patch-points', { type: 'geojson', data: EMPTY, promoteId: 'id' });
    const none: FilterSpecification = ['==', ['get', 'id'], ''];
    map.addLayer({
      id: 'patches-fill',
      type: 'fill',
      source: 'patches',
      minzoom: 10,
      paint: { 'fill-color': color, 'fill-opacity': fillOpacity() },
    });
    // every other site: its year/cause fill and a 1 px ink edge at 40 % (SPEC §4 C1)
    map.addLayer({
      id: 'patches-line',
      type: 'line',
      source: 'patches',
      minzoom: 10,
      paint: { 'line-color': BRAND.ink, 'line-width': 1, 'line-opacity': 0.4 },
    });
    map.addLayer({
      id: 'patches-hover',
      type: 'line',
      source: 'patches',
      minzoom: 10,
      paint: { 'line-color': BRAND.ink, 'line-width': 2, 'line-opacity': hovered(1, 0) },
    });
    // the selected site, the deck's mark: Signal Lime at 0.35 inside a 2 px dashed ink outline;
    // a thin ivory casing under the dashes keeps them readable on dark forest pictures
    map.addLayer({
      id: 'patches-selected-fill',
      type: 'fill',
      source: 'patches',
      filter: none,
      paint: { 'fill-color': BRAND.signal, 'fill-opacity': 0.35 },
    });
    map.addLayer({
      id: 'patches-selected-casing',
      type: 'line',
      source: 'patches',
      filter: none,
      paint: { 'line-color': BRAND.ivory, 'line-width': 4, 'line-opacity': 0.85 },
    });
    map.addLayer({
      id: 'patches-selected',
      type: 'line',
      source: 'patches',
      filter: none,
      paint: { 'line-color': BRAND.ink, 'line-width': 2, 'line-dasharray': [2, 1.5] },
    });
    // Zoomed out, 0.1-ha polygons are smaller than a pixel: show centroids instead.
    const fadeOut: ExpressionSpecification = ['interpolate', ['linear'], ['zoom'], 12.5, 1, 13.8, 0];
    map.addLayer({
      id: 'points',
      type: 'circle',
      source: 'patch-points',
      maxzoom: 14,
      paint: {
        'circle-color': color,
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 7, hovered(5, 3.5), 12, hovered(9, 7)],
        'circle-stroke-color': BRAND.ivory,
        'circle-stroke-width': hovered(2.2, 1.3),
        'circle-opacity': fadeOut,
        'circle-stroke-opacity': fadeOut,
      },
    });
    // gate 3 of the funnel: a ring round each v3 site (shown while the loss map is the overlay)
    map.addLayer({
      id: 'funnel-rings',
      type: 'circle',
      source: 'patch-points',
      layout: { visibility: 'none' },
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 10, 14, 18],
        'circle-color': 'rgba(0,0,0,0)',
        'circle-stroke-color': BRAND.signal,
        'circle-stroke-width': 2.5,
        'circle-stroke-opacity': 0.9,
        'circle-pitch-alignment': 'map',
      },
    });
    map.addLayer({
      id: 'points-selected',
      type: 'circle',
      source: 'patch-points',
      maxzoom: 14,
      filter: none,
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 7, 10, 12, 15],
        'circle-color': 'rgba(200,243,106,0.35)',
        'circle-stroke-color': BRAND.ink,
        'circle-stroke-width': 2,
        'circle-stroke-opacity': fadeOut,
        'circle-opacity': fadeOut,
      },
    });
  }
}

interface Tip {
  x: number;
  y: number;
  id: string;
}

/** One map overlay (swipe, notes, labels, points …): if it throws, only it disappears, never the whole app. */
class Overlay extends Component<{ name: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(e: unknown) {
    console.error(`[archa] map overlay "${this.props.name}" failed and was hidden`, e);
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

type Cam = { lng: number; lat: number; zoom: number };
const camOf = (m: MlMap): Cam => {
  const c = m.getCenter();
  return { lng: c.lng, lat: c.lat, zoom: m.getZoom() };
};
const sameCam = (a: Cam, b: Cam) =>
  Math.abs(a.lng - b.lng) < 1e-7 && Math.abs(a.lat - b.lat) < 1e-7 && Math.abs(a.zoom - b.zoom) < 1e-4;

/** Is the box on screen and clear of the tabs, the tool rail, the caption row and the legend (critic CR-10)?
 *  The legend is measured (`[data-map-legend]`); while it is away (drawing) its corner is assumed. */
function clearOfChrome(map: MlMap, b: BBox): boolean {
  const el = map.getContainer();
  const w = el.clientWidth;
  const h = el.clientHeight;
  const pts = [map.project([b[0], b[1]]), map.project([b[2], b[3]]), map.project([b[0], b[3]]), map.project([b[2], b[1]])];
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  if (x0 < 12 || y0 < 56 || x1 > w - 56 || y1 > h - 40) return false;
  const frame = el.getBoundingClientRect();
  const lg = (document.querySelector('[data-map-legend]') ?? document.querySelector('section[aria-label="Legend"]'))?.getBoundingClientRect();
  const legend =
    lg && lg.width > 0
      ? { l: lg.left - frame.left - 8, t: lg.top - frame.top - 8, r: lg.right - frame.left, b: lg.bottom - frame.top }
      : { l: w - 320, t: h - 140, r: w, b: h };
  return !(x1 > legend.l && x0 < legend.r && y1 > legend.t && y0 < legend.b);
}

export function MapView({ active }: { active: boolean }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [map, setMapLocal] = useState<MlMap | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [ready, setReady] = useState(false);
  const [tip, setTip] = useState<Tip | null>(null);
  /** the camera right after the last opening/overview framing, and the box it framed: CR-37 resize refit */
  const overview = useRef<{ cam: Cam; box: BBox } | null>(null);

  const meta = useMeta();
  const selection = useSelection();
  const colorBy = useUi((s) => s.colorBy);
  const showPatches = useUi((s) => s.showPatches);
  const overlays = useUi((s) => s.overlays);
  const opacity = useUi((s) => s.opacity);
  const basemapPref = useUi((s) => s.basemap);
  const selectedId = useUi((s) => s.selectedId);
  const selectSource = useUi((s) => s.selectSource);
  const focus = useUi((s) => s.focus);
  const area = useUi((s) => s.area);
  const period = useUi((s) => s.period);
  const causes = useUi((s) => s.causes);
  const drawing = useUi((s) => s.drawing);

  const years = meta.data?.years.loss ?? DEFAULT_LOSS_YEARS;
  const yearColors = useMemo(() => yearPalette(years, meta.data), [years, meta.data]);
  const basemapId = basemapPref ?? defaultBasemap(meta.data);

  const byId = useMemo(() => new Map(selection.all.map((f) => [f.properties.id, f])), [selection.all]);
  const byIdRef = useRef(byId);
  byIdRef.current = byId;
  useEffect(() => {
    useMapStore.setState({
      patchGeometry: (id: string) => byIdRef.current.get(id)?.geometry,
      patchProps: (id: string) => byIdRef.current.get(id)?.properties,
    });
    return () => useMapStore.setState({ patchGeometry: null, patchProps: null });
  }, []);

  // ---- create the map once
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const m = new MlMap({
      container: el,
      style: BASE_STYLE,
      center: [69.4, 40.6],
      zoom: 7,
      attributionControl: false,
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
      maxPitch: 72,
      renderWorldCopies: false,
      fadeDuration: 150,
    });
    m.touchZoomRotate.disableRotation();
    // MapLibre 6 rebuilds its style after a worker restart (tab shown again) or a lost WebGL context; until the new
    // style has loaded, every paint, layout or filter call throws "Style is not done loading", and thrown from a
    // React effect that ends on the error screen. Such calls wait for the rebuilt style instead of throwing.
    for (const k of ['setPaintProperty', 'setLayoutProperty', 'setFilter'] as const) {
      const call = (m[k] as (...a: unknown[]) => MlMap).bind(m);
      (m as unknown as Record<string, unknown>)[k] = (...a: unknown[]) => {
        const style = (m as unknown as { style?: { _loaded?: boolean } }).style;
        if (style && style._loaded === false) {
          m.once('style.load', () => {
            if (mapAlive(m)) call(...a);
          });
          return m;
        }
        return call(...a);
      };
    }
    m.addControl(new ScaleControl({ maxWidth: 110, unit: 'metric' }), 'bottom-left');
    m.addControl(new AttributionControl({ compact: true }), 'bottom-right');
    // MapLibre opens the compact attribution when the first sources arrive and keeps it open until a drag.
    // Fold it that first time (the ⓘ button opens it), so it does not run under the caption and coordinates.
    const attrib = el.querySelector('.maplibregl-ctrl-attrib');
    const fold = new MutationObserver(() => {
      if (!attrib?.classList.contains('maplibregl-compact-show')) return;
      attrib.classList.remove('maplibregl-compact-show');
      fold.disconnect();
    });
    if (attrib) fold.observe(attrib, { attributes: true, attributeFilter: ['class'] });
    m.on('load', () => setLoaded(true));
    setMapLocal(m);
    useMapStore.getState().setMap(m);
    return () => {
      fold.disconnect();
      useMapStore.getState().setMap(null);
      setLoaded(false);
      setReady(false);
      m.remove();
    };
  }, []);

  const areaSeen = useRef(false);
  // the map card's height for the panels in it (the alerts sheet must never run below the card). Set on the card:
  // the map chrome (MapChrome) is this element's sibling, so a variable set here never reached the sheet.
  useEffect(() => {
    const card = rootRef.current?.parentElement;
    if (!card) return;
    const ro = new ResizeObserver(() => card.style.setProperty('--archa-map-h', `${card.clientHeight}px`));
    ro.observe(card);
    return () => ro.disconnect();
  }, []);

  // ---- add sources and layers once meta is here
  useEffect(() => {
    if (!map || !loaded || !meta.data || ready) return;
    const data = meta.data;
    const color = colorExpr(colorBy, yearColors);
    // guarded (view.ts whenStyleReady): a style rebuild at this moment would otherwise throw and blank the app
    whenStyleReady(map, () => {
      addStaticLayers(map, data, color);
      setReady(true);
      useMapStore.getState().setReady(true);
      // first camera on Bostanlyk, where 201 of the 226 sites are; Zaamin is one tap away (DistrictJump)
      const bost = data.districts.features.find((f) => f.properties?.name === 'Bostanlyk' && f.geometry);
      const b = bost?.geometry ? geometryBBox(bost.geometry) : districtsBBox(data);
      if (b) {
        map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: FRAME_PADDING, duration: 0 });
        overview.current = { cam: camOf(map), box: b };
      }
    });
  }, [map, loaded, meta.data, ready, colorBy, yearColors]);

  // ---- compile the site layers' WebGL programs while the overview loads. They are drawn only from z10 (and the
  // selected outline only for a selection), so their shaders used to compile on the first zoom-in, inside the
  // card's flight: a single 350 ms frame. Copies drawn once under the pictures (hidden by them) build the
  // programs at load, then go.
  const hasSites = selection.inArea.length > 0;
  const warmed = useRef(false);
  useEffect(() => {
    if (!map || !ready || !hasSites || warmed.current) return;
    warmed.current = true;
    const ids = PATCH_LAYERS.filter((id) => !id.startsWith('points'));
    const under = map.getStyle().layers.find((l) => l.type === 'raster')?.id;
    const added: string[] = [];
    for (const id of ids) {
      const l = map.getStyle().layers.find((x) => x.id === id) as (LayerSpecification & { filter?: unknown }) | undefined;
      if (!l || map.getLayer(`warm-${id}`)) continue;
      const { filter: _f, minzoom: _a, maxzoom: _b, ...rest } = l as LayerSpecification & { filter?: unknown; minzoom?: number; maxzoom?: number };
      try {
        map.addLayer({ ...(rest as LayerSpecification), id: `warm-${id}`, layout: { visibility: 'visible' } } as LayerSpecification, under);
        added.push(`warm-${id}`);
      } catch {
        // the style is being rebuilt: warming is only a speed-up, skip it
      }
    }
    // once everything is drawn (the copies included), they go
    const drop = () => {
      if (!mapAlive(map)) return;
      for (const id of added) if (map.getLayer(id)) map.removeLayer(id);
    };
    const t = window.setTimeout(() => map.once('idle', drop), 300);
    return () => window.clearTimeout(t);
  }, [map, ready, hasSites]);

  // ---- pointer: hover, tooltip, click to select
  useEffect(() => {
    if (!map || !ready) return;
    let raf = 0;
    const layers = () => HIT_LAYERS.filter((id) => map.getLayer(id));
    // the map holds every year of the area (so sites can fade); only those in the period answer the pointer
    const shownAt = (pt: { x: number; y: number }) => {
      const { from, to } = useUi.getState().period;
      return map
        .queryRenderedFeatures([pt.x, pt.y], { layers: layers() })
        .find((f) => Number(f.properties?.year) >= from && Number(f.properties?.year) <= to);
    };
    const onMove = (e: { point: { x: number; y: number } }) => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        if (useUi.getState().drawing) {
          setTip(null);
          return;
        }
        const f = shownAt(e.point);
        const id = typeof f?.properties?.id === 'string' ? f.properties.id : null;
        useUi.getState().hover(id);
        map.getCanvas().style.cursor = id ? 'pointer' : '';
        setTip(id ? { x: e.point.x, y: e.point.y, id } : null);
      });
    };
    const onOut = () => {
      cancelAnimationFrame(raf);
      useUi.getState().hover(null);
      setTip(null);
    };
    const onClick = (e: { point: { x: number; y: number } }) => {
      if (useUi.getState().drawing) return;
      const f = shownAt(e.point);
      const id = typeof f?.properties?.id === 'string' ? f.properties.id : null;
      if (id) useUi.getState().select(id, 'map');
    };
    map.on('mousemove', onMove);
    map.on('mouseout', onOut);
    map.on('click', onClick);
    return () => {
      cancelAnimationFrame(raf);
      map.off('mousemove', onMove);
      map.off('mouseout', onOut);
      map.off('click', onClick);
    };
  }, [map, ready]);

  // ---- hover from anywhere (map or list) → feature-state, so list rows light up their patch
  useEffect(() => {
    if (!map || !ready) return;
    let prev: string | null = null;
    const apply = (id: string | null) => {
      for (const source of ['patches', 'patch-points']) {
        if (prev) map.setFeatureState({ source, id: prev }, { hover: false });
        if (id) map.setFeatureState({ source, id }, { hover: true });
      }
      prev = id;
    };
    apply(useUi.getState().hoveredId);
    return useUi.subscribe((s, p) => {
      if (s.hoveredId !== p.hoveredId) apply(s.hoveredId);
    });
  }, [map, ready]);

  // ---- data
  const points = useMemo<GeoJSON.FeatureCollection>(
    () => ({
      type: 'FeatureCollection',
      features: selection.inArea.map((f) => ({
        type: 'Feature',
        properties: f.properties,
        geometry: { type: 'Point', coordinates: polygonCentroid(f.geometry) },
      })),
    }),
    [selection.inArea],
  );
  useEffect(() => {
    if (!map || !ready) return;
    void (map.getSource('patches') as GeoJSONSource | undefined)?.setData({
      type: 'FeatureCollection',
      features: selection.inArea,
    });
    void (map.getSource('patch-points') as GeoJSONSource | undefined)?.setData(points);
  }, [map, ready, selection.inArea, points]);

  // ---- the period: sites leaving it fade out, sites entering it fade in and grow (year playback reads as growth)
  const shownPeriod = useRef<{ from: number; to: number } | null>(null);
  useEffect(() => {
    if (!map || !ready) return;
    const p0 = shownPeriod.current;
    const p1 = period;
    shownPeriod.current = p1;
    if (!p0 || (p0.from === p1.from && p0.to === p1.to) || prefersReducedMotion()) {
      applyPaint(map, sitePaint(['case', inPeriod(p1), 1, 0]));
      return;
    }
    const both: Ex = ['all', inPeriod(p0), inPeriod(p1)];
    const start = performance.now();
    const dur = 520;
    let raf = 0;
    const frame = () => {
      const t = Math.min(1, (performance.now() - start) / dur);
      const e = 1 - (1 - t) ** 3; // ease-out, the design system's curve family
      if (t >= 1) return applyPaint(map, sitePaint(['case', inPeriod(p1), 1, 0]));
      const f: Ex = ['case', both, 1, inPeriod(p1), e, inPeriod(p0), 1 - e, 0];
      const grow: Ex = ['case', both, 1, inPeriod(p1), 0.35 + 0.65 * e + 0.25 * Math.sin(Math.PI * e), 1];
      applyPaint(map, sitePaint(f, grow));
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      applyPaint(map, sitePaint(['case', inPeriod(p1), 1, 0]));
    };
  }, [map, ready, period]);

  // ---- zoomed out, the selected site's marker ring breathes gently, so the eye finds it (no glow: SPEC §2.5)
  useEffect(() => {
    if (!map || !ready || !selectedId || prefersReducedMotion()) return;
    let raf = 0;
    let last = 0;
    const t0 = performance.now();
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (now - last < 50) return; // ~20 fps is plenty for a slow pulse
      if (map.getZoom() >= 14) return; // the ring is faded out there: no repaints for nothing
      last = now;
      const s = 0.5 + 0.5 * Math.sin(((now - t0) / 1600) * Math.PI * 2);
      map.setPaintProperty('points-selected', 'circle-radius', ['interpolate', ['linear'], ['zoom'], 7, 10 + 4 * s, 12, 15 + 5 * s]);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [map, ready, selectedId]);

  // ---- colour by year or cause
  useEffect(() => {
    if (!map || !ready) return;
    const c = colorExpr(colorBy, yearColors);
    map.setPaintProperty('patches-fill', 'fill-color', c);
    map.setPaintProperty('points', 'circle-color', c);
  }, [map, ready, colorBy, yearColors]);

  // ---- visibility of rasters and patches
  // A change of the visible picture or overlay cross-fades (600 ms, or the tour step's xfade_ms): the old layer
  // fades out while the new one fades in, both drawn meanwhile. The first draw and reduced motion cut.
  const shownRasters = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!map || !ready || !meta.data) return;
    const target = (id: string, base: boolean) => (base ? 1 : (useUi.getState().opacity[id] ?? overlayOpacity(id)));
    const want = new Set(
      meta.data.layers.filter((l) => (isBasemap(l) ? l.id === basemapId : !!overlays[l.id])).map((l) => l.id),
    );
    // the 2018 picture lies under the 2025 one: holes in the 2025 composite (no clear view) show 2018 ground, not
    // sage blocks; switching years is then a plain fade of the upper picture
    const lower = meta.data.layers.find((l) => isBasemap(l) && l.id !== basemapId && l.id < (basemapId ?? ''));
    if (lower) want.add(lower.id);
    const prev = shownRasters.current;
    shownRasters.current = want;
    const ms = prefersReducedMotion() ? 0 : useView.getState().xfadeMs;
    const fades: { id: string; from: number; to: number }[] = [];
    for (const l of meta.data.layers) {
      const lid = `r-${l.id}`;
      if (!map.getLayer(lid)) continue;
      const on = want.has(l.id);
      const was = prev ? prev.has(l.id) : on;
      if (!prev || ms === 0 || on === was) {
        map.setLayoutProperty(lid, 'visibility', on ? 'visible' : 'none');
        if (on) map.setPaintProperty(lid, 'raster-opacity', target(l.id, isBasemap(l)));
        continue;
      }
      map.setLayoutProperty(lid, 'visibility', 'visible');
      const from = on ? 0 : (map.getPaintProperty(lid, 'raster-opacity') as number) ?? target(l.id, isBasemap(l));
      fades.push({ id: l.id, from, to: on ? target(l.id, isBasemap(l)) : 0 });
    }
    if (!fades.length) return;
    const start = performance.now();
    let raf = 0;
    const frame = () => {
      const t = Math.min(1, (performance.now() - start) / ms);
      for (const f of fades) map.setPaintProperty(`r-${f.id}`, 'raster-opacity', f.from + (f.to - f.from) * t);
      if (t < 1) raf = requestAnimationFrame(frame);
      else for (const f of fades) if (f.to === 0) map.setLayoutProperty(`r-${f.id}`, 'visibility', 'none');
    };
    for (const f of fades) map.setPaintProperty(`r-${f.id}`, 'raster-opacity', f.from);
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      if (!mapAlive(map)) return; // the map was removed first (unmount, HMR): nothing to settle
      // a newer change takes over: settle these layers at their end state
      for (const f of fades) {
        map.setPaintProperty(`r-${f.id}`, 'raster-opacity', f.to === 0 ? 0 : f.to);
        if (f.to === 0 && !shownRasters.current?.has(f.id)) map.setLayoutProperty(`r-${f.id}`, 'visibility', 'none');
      }
    };
  }, [map, ready, meta.data, basemapId, overlays, showPatches]);

  // ---- the loss sites on/off (legend switch, `sites=0` in a link): a fade over the cross-fade time, not a cut,
  // so gate 3 of the funnel can reveal them
  const sitesShown = useRef<boolean | null>(null);
  useEffect(() => {
    if (!map || !ready) return;
    const was = sitesShown.current;
    sitesShown.current = showPatches;
    const comparingNow = useView.getState().compare !== null;
    const setVis = (on: boolean) => {
      for (const id of PATCH_LAYERS) {
        // an opened site keeps its outline even while the sites are hidden (sites=0)
        const fill = id === 'patches-fill' || id === 'patches-selected-fill';
        const show = (on || id.startsWith('patches-selected') || id === 'points-selected') && !(fill && comparingNow);
        if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', show ? 'visible' : 'none');
      }
    };
    const p = useUi.getState().period;
    const full = () => applyPaint(map, sitePaint(['case', inPeriod(p), 1, 0]));
    const ms = prefersReducedMotion() ? 0 : useView.getState().xfadeMs;
    if (was === null || was === showPatches || ms === 0) {
      setVis(showPatches);
      full();
      return;
    }
    setVis(true);
    const start = performance.now();
    let raf = 0;
    const frame = () => {
      const t = Math.min(1, (performance.now() - start) / ms);
      const e = showPatches ? t : 1 - t;
      applyPaint(map, sitePaint(['case', inPeriod(p), e, 0], ['case', inPeriod(p), 0.6 + 0.4 * e, 1]));
      if (t < 1) raf = requestAnimationFrame(frame);
      else {
        full();
        if (!showPatches) setVis(false);
      }
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      if (!mapAlive(map)) return; // the map was removed first (unmount, HMR)
      full();
      setVis(useUi.getState().showPatches);
    };
  }, [map, ready, showPatches]);

  // ---- funnel scene: while a funnel mask (baseline, v2, loss) is the shown overlay, the pictures go quiet
  // (desaturated, darker) so the mask reads from the back of a room; v3 sites get a pulsing lime ring
  const funnelMask = useMemo(() => Object.keys(overlays).find((id) => overlays[id] && FUNNEL_MASKS.includes(id)) ?? null, [overlays]);
  // the forest map belongs to the same dark stage (it sits between the funnel's gates)
  // a site card is never on the dark stage: with a site open, the picture stays in full colour
  const quietStage = useMemo(
    () => !selectedId && (!!funnelMask || Object.keys(overlays).some((id) => overlays[id] && (id.startsWith('forest_') || id === 'hansen_loss'))),
    [overlays, funnelMask, selectedId],
  );
  useEffect(() => {
    if (!map || !ready || !meta.data) return;
    const ms = prefersReducedMotion() ? 0 : useView.getState().xfadeMs;
    const quiet = quietStage;
    for (const l of meta.data.layers.filter(isBasemap)) {
      const lid = `r-${l.id}`;
      if (!map.getLayer(lid)) continue;
      map.setPaintProperty(lid, 'raster-saturation-transition', { duration: ms, delay: 0 });
      map.setPaintProperty(lid, 'raster-brightness-max-transition', { duration: ms, delay: 0 });
      map.setPaintProperty(lid, 'raster-saturation', quiet ? -0.7 : 0);
      map.setPaintProperty(lid, 'raster-brightness-max', quiet ? 0.55 : 1);
    }
    // holes in the pictures (water, no clear view) must not glow pale on the quiet picture
    map.setPaintProperty('bg', 'background-color-transition', { duration: ms, delay: 0 });
    map.setPaintProperty('bg', 'background-color', quiet ? '#3a403c' : BRAND.sage);
    if (map.getLayer('district-ground')) map.setPaintProperty('district-ground', 'fill-color', quiet ? '#3a403c' : GROUND);
    // the forest map (dark green tiles) is lifted to a light, saturated green on the dark stage, so "this much is
    // called forest" reads as clearly as the veil and the orange patches
    for (const id of ['forest_2018', 'forest_2025']) {
      const lid = `r-${id}`;
      if (!map.getLayer(lid)) continue;
      map.setPaintProperty(lid, 'raster-brightness-min', quiet ? 0.42 : 0);
      map.setPaintProperty(lid, 'raster-saturation', quiet ? 0.55 : 0);
      map.setPaintProperty(lid, 'raster-contrast', quiet ? 0.15 : 0);
    }
    for (const id of FUNNEL_MASKS) {
      if (!map.getLayer(`r-${id}`)) continue;
      // the grey baseline as a light veil on the dark picture
      map.setPaintProperty(`r-${id}`, 'raster-brightness-min', id === 'loss_2018_2025' && quiet ? 0.35 : 0);
    }
    if (map.getLayer('funnel-rings')) map.setLayoutProperty('funnel-rings', 'visibility', funnelMask === 'loss_v3' ? 'visible' : 'none');
  }, [map, ready, meta.data, funnelMask, quietStage]);
  useEffect(() => {
    if (!map || !ready || funnelMask !== 'loss_v3' || prefersReducedMotion()) return;
    let raf = 0;
    let last = 0;
    const t0 = performance.now();
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (now - last < 50) return;
      last = now;
      const s = 0.5 + 0.5 * Math.sin(((now - t0) / 1400) * Math.PI * 2);
      if (map.getLayer('funnel-rings')) {
        map.setPaintProperty('funnel-rings', 'circle-radius', ['interpolate', ['linear'], ['zoom'], 10, 8 + 4 * s, 14, 14 + 7 * s]);
        map.setPaintProperty('funnel-rings', 'circle-stroke-opacity', 0.55 + 0.45 * (1 - s));
      }
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [map, ready, funnelMask]);

  // ---- overlay opacity (legend slider)
  useEffect(() => {
    if (!map || !ready || !meta.data) return;
    for (const l of meta.data.layers) {
      if (isBasemap(l) || !map.getLayer(`r-${l.id}`)) continue;
      map.setPaintProperty(`r-${l.id}`, 'raster-opacity', opacity[l.id] ?? overlayOpacity(l.id));
    }
  }, [map, ready, meta.data, opacity]);

  // ---- selected fill and outline (and no year fill under them: feature-state "selected", read by patches-fill)
  useEffect(() => {
    if (!map || !ready) return;
    const f: FilterSpecification = ['==', ['get', 'id'], selectedId ?? ''];
    for (const id of SELECTED_LAYERS) map.setFilter(id, f);
    if (!selectedId) return;
    map.setFeatureState({ source: 'patches', id: selectedId }, { selected: true });
    return () => {
      try {
        map.setFeatureState({ source: 'patches', id: selectedId }, { selected: false });
      } catch {
        // the map was removed first (page unmount): nothing to clear
      }
    };
  }, [map, ready, selectedId]);

  // ---- while comparing, every site is outline only (the 2025 ground inside must show); the selected one keeps its
  // dashed ink outline, without its lime fill
  const comparing = useView((st) => st.compare !== null);
  useEffect(() => {
    if (!map || !ready || !map.getLayer('patches-fill')) return;
    map.setLayoutProperty('patches-fill', 'visibility', comparing || !useUi.getState().showPatches ? 'none' : 'visible');
    if (map.getLayer('patches-selected-fill')) map.setLayoutProperty('patches-selected-fill', 'visibility', comparing ? 'none' : 'visible');
  }, [map, ready, comparing]);

  // ---- fly to the selection (only when the list or the card asked: a map click keeps the camera)
  useEffect(() => {
    if (!map || !ready || !selectedId || selectSource === 'map' || linkOwnsCamera()) return;
    const f = byIdRef.current.get(selectedId);
    if (!f) return;
    const b = geometryBBox(f.geometry);
    const [w, s, e, n] = b;
    // start after the click's own work has painted, so the first frames of the move are not lost
    let r2 = 0;
    const r1 = requestAnimationFrame(() => {
      r2 = requestAnimationFrame(() => {
        if (linkOwnsCamera()) return; // a link applied meanwhile placed the camera itself
        if (useView.getState().terrain3d) {
          // in 3D: a slow, smooth flight that ends pitched over the site
          const cam = map.cameraForBounds([[w, s], [e, n]], { padding: patchPadding(map), maxZoom: SITE_MAX_ZOOM - 0.3 });
          if (cam?.center) {
            map.flyTo({
              center: cam.center,
              zoom: Math.min(cam.zoom ?? SITE_MAX_ZOOM, SITE_MAX_ZOOM - 0.3),
              pitch: SITE_PITCH,
              bearing: siteBearing(f.properties.northness),
              duration: flyMs(2600),
              curve: 1.4,
              essential: true,
            });
            return;
          }
        }
        moveCamera(map, b, patchPadding(map), SITE_MAX_ZOOM);
      });
    });
    return () => {
      cancelAnimationFrame(r1);
      cancelAnimationFrame(r2);
    };
  }, [map, ready, selectedId, selectSource, focus?.n]);

  // ---- area: veil outside, outline inside, frame named areas
  useEffect(() => {
    if (!map || !ready || !meta.data) return;
    const src = map.getSource('area') as GeoJSONSource | undefined;
    const r = area ? resolveArea(area, meta.data) : null;
    void src?.setData(
      r
        ? {
            type: 'FeatureCollection',
            features: [
              { type: 'Feature', properties: { role: 'mask' }, geometry: invertedPolygon(r.geometry) },
              { type: 'Feature', properties: { role: 'outline' }, geometry: r.geometry },
            ],
          }
        : EMPTY,
    );
    let b: BBox | null = null;
    if (r && (area?.type === 'district' || area?.type === 'protected_area')) b = r.bbox;
    if (!area) b = districtsBBox(meta.data);
    // the first run (no area chosen yet) keeps the opening camera on Bostanlyk
    const first = !areaSeen.current;
    areaSeen.current = true;
    if (first && !area) return;
    // a drawn area stays where it was drawn, unless part of it is under the chrome (the legend comes back after
    // drawing: critic CR-10): then it moves clear, never zooming in
    const drawn = r && area?.type === 'polygon' ? r.bbox : null;
    if ((!b && !drawn) || consumeLinkArea(area) || linkOwnsCamera()) return;
    const box = b;
    // the same move as "Show the whole area", started after the menu's click has painted.
    // Checked again then: a deep link can place the camera between this effect and these frames, and this move
    // must not fly back over it (a fresh #/map?patch=… stayed on the overview: SPEC §4 C1).
    let r2 = 0;
    const r1 = requestAnimationFrame(() => {
      r2 = requestAnimationFrame(() => {
        if (linkOwnsCamera()) return;
        if (box) {
          moveCamera(map, box, FRAME_PADDING);
          if (!area) map.once('moveend', () => (overview.current = { cam: camOf(map), box }));
          return;
        }
        if (drawn && !clearOfChrome(map, drawn)) moveCamera(map, drawn, patchPadding(map), map.getZoom());
      });
    });
    return () => {
      cancelAnimationFrame(r1);
      cancelAnimationFrame(r2);
    };
  }, [map, ready, meta.data, area]);

  // ---- after a window resize, the opening (or overview) frame is fitted again if nobody moved the camera since
  // it was framed (critic CR-37: opened at 1920, then at 1280 the districts were cut)
  useEffect(() => {
    if (!map || !ready) return;
    const onResize = () => {
      const o = overview.current;
      const el = map.getContainer();
      if (!o || el.clientWidth < 200 || el.clientHeight < 160 || !sameCam(o.cam, camOf(map))) return;
      const b = o.box;
      map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: FRAME_PADDING, duration: 0 });
      overview.current = { cam: camOf(map), box: b };
    };
    map.on('resize', onResize);
    return () => {
      map.off('resize', onResize);
    };
  }, [map, ready]);

  // ---- Esc closes the card (not while drawing or in a dialog)
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      const s = useUi.getState();
      // a tooltip, menu or dialog that took this Esc (Radix marks it handled) closes alone; the card stays open
      if (e.key === 'Escape' && !e.defaultPrevented && !s.drawing && !s.exportOpen && s.selectedId) s.select(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active]);

  useTerrain(map, ready, meta.data);

  const tipFeature: PatchFeature | undefined = tip ? byId.get(tip.id) : undefined;
  const noPatches = !selection.isLoading && !selection.error && ready && selection.features.length === 0;
  const notes = useMapNotesNode();
  const emptyText = noPatches ? emptyReason({ areaMissing: selection.areaMissing, area, period, causes }) : '';
  // in MapChrome's note stack when it is there (one column of notes under the tabs, nothing overlaps);
  // until then in its old spot, centred under the tabs
  const emptyNote = (
    <AnimatePresence>
      {noPatches && !drawing ? (
        <motion.div
          key="empty"
          data-map-note="empty"
          role="status"
          initial={{ opacity: 0, y: -4 }}
          animate={{ opacity: 1, y: 0, transition: { duration: DUR.small, ease: EASE_OUT } }}
          exit={{ opacity: 0, transition: { duration: 0.11, ease: EASE_EXIT } }}
          title={emptyText}
          className={cn(
            'flex min-h-7 w-fit max-w-[360px] items-center gap-1.5 rounded-lg border border-ink/10 bg-paper/94 px-2.5 py-1 text-[12px] leading-4 font-medium tracking-[0.01em] text-ink-2 shadow-[0_1px_2px_rgb(11_13_12/0.06),0_4px_12px_rgb(11_13_12/0.08)]',
            !notes && 'absolute top-16 left-1/2 z-20 -translate-x-1/2',
          )}
        >
          <SearchX className="size-3.5 shrink-0 text-ink-3" aria-hidden />
          <span className="min-w-0">{emptyText}</span>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );

  return (
    <div ref={rootRef} data-tour="map" className="archa-map absolute inset-0 overflow-hidden bg-sage">
      {/* h-full/w-full, not absolute inset-0: maplibre-gl.css (unlayered) sets `.maplibregl-map { position: relative }`
          on this element and wins over Tailwind's layered utilities. */}
      <div ref={containerRef} className="h-full w-full" />
      <Overlay name="compare">
        <CompareSwipe />
      </Overlay>
      <Overlay name="missing-tiles">
        <MissingTiles />
      </Overlay>
      <Overlay name="validation-points">
        <ValidationPoints />
      </Overlay>
      <Overlay name="alerts">
        <AlertsChip />
      </Overlay>
      <Overlay name="place-labels">
        <PlaceLabels />
      </Overlay>
      <Overlay name="district-jump">
        <DistrictJump />
      </Overlay>

      {notes ? createPortal(emptyNote, notes) : emptyNote}

      {tip && tipFeature ? (
        <div
          className="pointer-events-none absolute z-30 flex flex-col items-start gap-1"
          style={{
            // keep the tooltip inside the map near the right and bottom edges
            left: Math.min(tip.x + 14, (rootRef.current?.clientWidth ?? Infinity) - 230),
            top: Math.min(tip.y + 14, (rootRef.current?.clientHeight ?? Infinity) - 70),
          }}
        >
          <span className="num rounded-full bg-ink px-2.5 py-1 text-[12px] font-semibold tracking-[0.02em] text-ivory">
            {tipFeature.properties.id}
          </span>
          <span className="rounded-lg border border-ink/10 bg-paper/94 px-2.5 py-1 text-[12px] text-ink-2 shadow-[0_1px_2px_rgb(11_13_12/0.06),0_4px_12px_rgb(11_13_12/0.08)]">
            <span className="num font-semibold text-ink">{formatArea(tipFeature.properties.area)}</span> ·{' '}
            <span className="num">{tipFeature.properties.year}</span> · {causeShort(tipFeature.properties)}
          </span>
        </div>
      ) : null}

      {meta.error || (selection.error && !selection.isLoading) ? (
        <div className="absolute inset-0 z-40 grid place-items-center bg-ivory/80">
          <div className="w-80 rounded-2xl border border-ink/10 bg-paper p-4 shadow-[0_8px_24px_rgb(11_13_12/0.12)]">
            <ErrorState error={meta.error ?? selection.error} onRetry={selection.refetch} title="Map data didn't load" />
          </div>
        </div>
      ) : !ready || selection.isLoading ? (
        <div className="pointer-events-none absolute inset-0 z-40 grid place-items-center">
          <div
            role="status"
            className="flex items-center gap-2.5 rounded-full border border-ink/10 bg-paper/94 px-4 py-2 text-[13px] font-medium text-ink-2 shadow-[0_1px_2px_rgb(11_13_12/0.06),0_4px_12px_rgb(11_13_12/0.08)]"
          >
            <span className="size-3.5 animate-spin rounded-full border-2 border-forest border-t-transparent motion-reduce:animate-none" />
            Loading map data
          </div>
        </div>
      ) : null}
    </div>
  );
}
