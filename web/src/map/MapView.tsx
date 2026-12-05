// Main map (brief §3.1, §4). Raster layers come from meta.layers (never hard-coded).
// Patches are a GeoJSON source fed by useSelection(), so the map, the Loss sites list,
// the summary and the export counter always show the same patches.
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AttributionControl,
  FullscreenControl,
  Map as MlMap,
  NavigationControl,
  ScaleControl,
  type ExpressionSpecification,
  type FilterSpecification,
  type GeoJSONSource,
  type StyleSpecification,
} from 'maplibre-gl';
import type * as GeoJSON from 'geojson';
import { AnimatePresence, motion } from 'motion/react';
import { useMeta } from '@/api/client';
import type { Meta, PatchFeature } from '@/api/types';
import { ErrorState } from '@/components/States';
import { BRAND, CAUSES, yearPalette } from '@/lib/colors';
import { formatArea, formatLat, formatLon } from '@/lib/format';
import { geometryBBox, polygonCentroid, type AreaGeometry, type BBox } from '@/lib/geo';
import { DUR, EASE_OUT, flyMs } from '@/lib/motion';
import { emptyReason } from '@/lib/reasons';
import { resolveArea } from '@/lib/select';
import { DEFAULT_LOSS_YEARS, useSelection } from '@/lib/useSelection';
import { defaultBasemap, isBasemap, tileUrl } from '@/map/layers';
import { useMapStore } from '@/map/mapRef';
import { cn } from '@/lib/utils';
import { useUi, type ColorBy } from '@/store/ui';

const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };
const BASE_STYLE: StyleSpecification = {
  version: 8,
  sources: {},
  layers: [{ id: 'bg', type: 'background', paint: { 'background-color': BRAND.obsidian } }],
};
const OVERLAY_OPACITY: Record<string, number> = {
  forest_2018: 0.7,
  forest_2025: 0.7,
  dndvi_2018_2025: 0.78,
  loss_year: 0.95,
  hansen_loss: 0.9,
};
const PATCH_LAYERS = [
  'patches-fill',
  'patches-casing',
  'patches-line',
  'patches-hover',
  'patches-selected-glow',
  'patches-selected',
  'points',
  'points-selected',
];
const HIT_LAYERS = ['patches-fill', 'points'];

function colorExpr(colorBy: ColorBy, years: Record<number, string>): ExpressionSpecification {
  if (colorBy === 'cause') {
    return [
      'match',
      ['get', 'presumed_cause'],
      'logging',
      CAUSES.logging.color,
      'fire',
      CAUSES.fire.color,
      'natural_degradation',
      CAUSES.natural_degradation.color,
      BRAND.satellite,
    ];
  }
  const pairs = Object.entries(years).flatMap(([y, c]) => [Number(y), c]);
  return ['match', ['get', 'year'], ...pairs, BRAND.satellite] as unknown as ExpressionSpecification;
}

const hovered = (on: number | string, off: number | string) =>
  ['case', ['boolean', ['feature-state', 'hover'], false], on, off] as unknown as ExpressionSpecification;

function signedArea(ring: GeoJSON.Position[]): number {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  return a / 2;
}

/** World polygon with the area cut out: dims everything outside the chosen area. */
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

function unionBBox(boxes: BBox[]): BBox | null {
  if (!boxes.length) return null;
  return boxes.reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);
}

function addStaticLayers(map: MlMap, meta: Meta, color: ExpressionSpecification) {
  const basemaps = meta.layers.filter(isBasemap);
  const overlays = meta.layers.filter((l) => !isBasemap(l));
  for (const l of [...basemaps, ...overlays]) {
    const id = `r-${l.id}`;
    if (map.getSource(id)) continue;
    map.addSource(id, {
      type: 'raster',
      tiles: [tileUrl(l.tiles)],
      tileSize: 256,
      maxzoom: 14, // Sentinel-2 is 10 m: deeper zooms over-zoom z14 instead of asking for missing tiles
      attribution: l.attribution,
    });
    map.addLayer({
      id,
      type: 'raster',
      source: id,
      layout: { visibility: 'none' },
      paint: {
        'raster-opacity': isBasemap(l) ? 1 : (OVERLAY_OPACITY[l.id] ?? 0.85),
        'raster-resampling': isBasemap(l) ? 'linear' : 'nearest',
        'raster-fade-duration': 150,
      },
    });
  }

  if (!map.getSource('protected')) {
    map.addSource('protected', { type: 'geojson', data: meta.protected_areas });
    map.addLayer({
      id: 'protected-fill',
      type: 'fill',
      source: 'protected',
      paint: { 'fill-color': BRAND.deepForest, 'fill-opacity': 0.16 },
    });
    map.addLayer({
      id: 'protected-line',
      type: 'line',
      source: 'protected',
      paint: { 'line-color': BRAND.mist, 'line-width': 1.2, 'line-opacity': 0.75, 'line-dasharray': [2, 2] },
    });
  }
  if (!map.getSource('districts')) {
    map.addSource('districts', { type: 'geojson', data: meta.districts });
    map.addLayer({
      id: 'districts-casing',
      type: 'line',
      source: 'districts',
      paint: { 'line-color': BRAND.obsidian, 'line-width': 4, 'line-opacity': 0.45 },
    });
    map.addLayer({
      id: 'districts-line',
      type: 'line',
      source: 'districts',
      paint: { 'line-color': BRAND.ivory, 'line-width': 1.4, 'line-opacity': 0.85 },
    });
  }
  if (!map.getSource('area')) {
    map.addSource('area', { type: 'geojson', data: EMPTY });
    map.addLayer({
      id: 'area-mask',
      type: 'fill',
      source: 'area',
      filter: ['==', ['get', 'role'], 'mask'],
      paint: { 'fill-color': BRAND.obsidian, 'fill-opacity': 0.5 },
    });
    map.addLayer({
      id: 'area-line',
      type: 'line',
      source: 'area',
      filter: ['==', ['get', 'role'], 'outline'],
      paint: { 'line-color': BRAND.signal, 'line-width': 2.25 },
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
      paint: {
        'fill-color': color,
        'fill-opacity': ['interpolate', ['linear'], ['zoom'], 10, hovered(0.55, 0.3), 13, hovered(0.85, 0.6)],
      },
    });
    map.addLayer({
      id: 'patches-casing',
      type: 'line',
      source: 'patches',
      minzoom: 10,
      paint: { 'line-color': BRAND.obsidian, 'line-width': 3.2, 'line-opacity': 0.55 },
    });
    map.addLayer({
      id: 'patches-line',
      type: 'line',
      source: 'patches',
      minzoom: 10,
      paint: { 'line-color': color, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 1, 15, 2] },
    });
    map.addLayer({
      id: 'patches-hover',
      type: 'line',
      source: 'patches',
      minzoom: 10,
      paint: { 'line-color': BRAND.ivory, 'line-width': 2, 'line-opacity': hovered(1, 0) },
    });
    map.addLayer({
      id: 'patches-selected-glow',
      type: 'line',
      source: 'patches',
      filter: none,
      paint: { 'line-color': BRAND.signal, 'line-width': 12, 'line-opacity': 0.35, 'line-blur': 6 },
    });
    map.addLayer({
      id: 'patches-selected',
      type: 'line',
      source: 'patches',
      filter: none,
      paint: { 'line-color': BRAND.signal, 'line-width': 3 },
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
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 7, 3, 12, 6.5],
        'circle-stroke-color': hovered(BRAND.ivory, BRAND.obsidian),
        'circle-stroke-width': hovered(2, 1.25),
        'circle-opacity': fadeOut,
        'circle-stroke-opacity': fadeOut,
      },
    });
    map.addLayer({
      id: 'points-selected',
      type: 'circle',
      source: 'patch-points',
      maxzoom: 14,
      filter: none,
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 7, 7.5, 12, 11],
        'circle-color': 'rgba(0,0,0,0)',
        'circle-stroke-color': BRAND.signal,
        'circle-stroke-width': 2.5,
        'circle-stroke-opacity': fadeOut,
      },
    });
  }
}

interface Tip {
  x: number;
  y: number;
  id: string;
}

export function MapView({ active }: { active: boolean }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [map, setMapLocal] = useState<MlMap | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [ready, setReady] = useState(false);
  const [tip, setTip] = useState<Tip | null>(null);
  const [cursor, setCursor] = useState<{ lng: number; lat: number } | null>(null);

  const meta = useMeta();
  const selection = useSelection();
  const colorBy = useUi((s) => s.colorBy);
  const showPatches = useUi((s) => s.showPatches);
  const overlays = useUi((s) => s.overlays);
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
      maxPitch: 0,
      renderWorldCopies: false,
      fadeDuration: 150,
    });
    m.touchZoomRotate.disableRotation();
    m.addControl(new NavigationControl({ showCompass: false }), 'top-right');
    m.addControl(
      new FullscreenControl({ container: rootRef.current?.closest('section') ?? rootRef.current ?? undefined }),
      'top-right',
    );
    m.addControl(new ScaleControl({ maxWidth: 120, unit: 'metric' }), 'bottom-left');
    m.addControl(new AttributionControl({ compact: true }), 'bottom-right');
    m.on('load', () => setLoaded(true));
    setMapLocal(m);
    useMapStore.getState().setMap(m);
    return () => {
      useMapStore.getState().setMap(null);
      setLoaded(false);
      setReady(false);
      m.remove();
    };
  }, []);

  // ---- add sources and layers once meta is here
  useEffect(() => {
    if (!map || !loaded || !meta.data || ready) return;
    addStaticLayers(map, meta.data, colorExpr(colorBy, yearColors));
    setReady(true);
    useMapStore.getState().setReady(true);
    // frame both districts on first load
    const boxes = meta.data.districts.features.filter((f) => f.geometry).map((f) => geometryBBox(f.geometry));
    const b = unionBBox(boxes);
    if (b) map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 48, duration: 0 });
  }, [map, loaded, meta.data, ready, colorBy, yearColors]);

  // ---- pointer: hover, tooltip, cursor coordinates, click to select
  useEffect(() => {
    if (!map || !ready) return;
    let raf = 0;
    const layers = () => HIT_LAYERS.filter((id) => map.getLayer(id));
    const onMove = (e: { point: { x: number; y: number }; lngLat: { lng: number; lat: number } }) => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        setCursor({ lng: e.lngLat.lng, lat: e.lngLat.lat });
        if (useUi.getState().drawing) {
          setTip(null);
          return;
        }
        const f = map.queryRenderedFeatures([e.point.x, e.point.y], { layers: layers() })[0];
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
      setCursor(null);
    };
    const onClick = (e: { point: { x: number; y: number } }) => {
      if (useUi.getState().drawing) return;
      const f = map.queryRenderedFeatures([e.point.x, e.point.y], { layers: layers() })[0];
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
      features: selection.features.map((f) => ({
        type: 'Feature',
        properties: f.properties,
        geometry: { type: 'Point', coordinates: polygonCentroid(f.geometry) },
      })),
    }),
    [selection.features],
  );
  useEffect(() => {
    if (!map || !ready) return;
    void (map.getSource('patches') as GeoJSONSource | undefined)?.setData({
      type: 'FeatureCollection',
      features: selection.features,
    });
    void (map.getSource('patch-points') as GeoJSONSource | undefined)?.setData(points);
  }, [map, ready, selection.features, points]);

  // ---- colour by year or cause
  useEffect(() => {
    if (!map || !ready) return;
    const c = colorExpr(colorBy, yearColors);
    map.setPaintProperty('patches-fill', 'fill-color', c);
    map.setPaintProperty('patches-line', 'line-color', c);
    map.setPaintProperty('points', 'circle-color', c);
  }, [map, ready, colorBy, yearColors]);

  // ---- visibility of rasters and patches
  useEffect(() => {
    if (!map || !ready || !meta.data) return;
    for (const l of meta.data.layers) {
      const on = isBasemap(l) ? l.id === basemapId : !!overlays[l.id];
      if (map.getLayer(`r-${l.id}`)) map.setLayoutProperty(`r-${l.id}`, 'visibility', on ? 'visible' : 'none');
    }
    for (const id of PATCH_LAYERS) map.setLayoutProperty(id, 'visibility', showPatches ? 'visible' : 'none');
  }, [map, ready, meta.data, basemapId, overlays, showPatches]);

  // ---- selected outline
  useEffect(() => {
    if (!map || !ready) return;
    const f: FilterSpecification = ['==', ['get', 'id'], selectedId ?? ''];
    for (const id of ['patches-selected-glow', 'patches-selected', 'points-selected']) map.setFilter(id, f);
  }, [map, ready, selectedId]);

  // ---- fly to the selection (only when the list or the card asked: a map click keeps the camera)
  useEffect(() => {
    if (!map || !ready || !selectedId || selectSource === 'map') return;
    const f = byIdRef.current.get(selectedId);
    if (!f) return;
    const [w, s, e, n] = geometryBBox(f.geometry);
    map.fitBounds([[w, s], [e, n]], { padding: 110, maxZoom: 15.5, duration: flyMs(), linear: true, essential: true });
  }, [map, ready, selectedId, selectSource, focus?.n]);

  // ---- area: dim outside, outline inside, frame named areas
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
    if (!area) b = unionBBox(meta.data.districts.features.filter((f) => f.geometry).map((f) => geometryBBox(f.geometry)));
    if (b) map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 56, duration: flyMs(), linear: true, essential: true });
  }, [map, ready, meta.data, area]);

  // ---- Esc closes the card (not while drawing or in a dialog)
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      const s = useUi.getState();
      if (e.key === 'Escape' && !s.drawing && !s.exportOpen && s.selectedId) s.select(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active]);

  const sensor = meta.data?.sensor;
  const caption = sensor ? `${sensor.name} ${sensor.level}, ${sensor.window}, areas in ${sensor.area_crs}` : null;
  const tipFeature: PatchFeature | undefined = tip ? byId.get(tip.id) : undefined;
  const noPatches = !selection.isLoading && !selection.error && ready && selection.features.length === 0;

  return (
    <div ref={rootRef} className="archa-map absolute inset-0 overflow-hidden bg-obsidian">
      <div ref={containerRef} className="absolute inset-0" />

      {caption ? (
        <div className="pointer-events-none absolute top-3 left-3 z-10 max-w-[calc(100%-6rem)] rounded-lg border bg-obsidian/80 px-2.5 py-1.5 backdrop-blur-sm">
          <p className="num line text-[11.5px] text-mist">{caption}</p>
        </div>
      ) : null}

      <div
        className={cn(
          'pointer-events-none absolute right-3 bottom-9 z-10 rounded-md bg-obsidian/75 px-2 py-1 backdrop-blur-sm transition-opacity duration-(--duration-hover)',
          cursor ? 'opacity-100' : 'opacity-0',
        )}
        aria-hidden
      >
        <p className="num text-[11.5px] text-mist">
          {cursor ? `${formatLat(cursor.lat)}, ${formatLon(cursor.lng)}` : ' '}
        </p>
      </div>

      <AnimatePresence>
        {noPatches && !drawing ? (
          <motion.div
            key="empty"
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: DUR.panel, ease: EASE_OUT }}
            className="absolute top-14 left-1/2 z-10 -translate-x-1/2 rounded-lg border bg-panel/95 px-3 py-2 text-sm text-ivory shadow-xl backdrop-blur"
          >
            {emptyReason({ areaMissing: selection.areaMissing, area, period, causes })}
          </motion.div>
        ) : null}
      </AnimatePresence>

      {tip && tipFeature ? (
        <div
          className="pointer-events-none absolute z-20 rounded-lg border bg-popover/95 px-2.5 py-1.5 shadow-xl backdrop-blur"
          style={{
            // keep the tooltip inside the map near the right and bottom edges
            left: Math.min(tip.x + 14, (rootRef.current?.clientWidth ?? Infinity) - 240),
            top: Math.min(tip.y + 14, (rootRef.current?.clientHeight ?? Infinity) - 64),
          }}
        >
          <p className="num text-[12.5px] font-semibold text-ivory">{tipFeature.properties.id}</p>
          <p className="text-xs text-satellite">
            <span className="num text-mist">{formatArea(tipFeature.properties.area)}</span>, {tipFeature.properties.year},{' '}
            {CAUSES[tipFeature.properties.presumed_cause]?.label ?? tipFeature.properties.presumed_cause}
          </p>
        </div>
      ) : null}

      {meta.error || (selection.error && !selection.isLoading) ? (
        <div className="absolute inset-0 z-30 grid place-items-center bg-obsidian/70 backdrop-blur-sm">
          <div className="w-80 rounded-xl border bg-panel p-4 shadow-2xl">
            <ErrorState error={meta.error ?? selection.error} onRetry={selection.refetch} title="Map data didn't load" />
          </div>
        </div>
      ) : !ready || selection.isLoading ? (
        <div className="pointer-events-none absolute inset-0 z-30 grid place-items-center">
          <div role="status" className="flex items-center gap-2.5 rounded-lg border bg-panel/90 px-3 py-2 text-sm text-mist">
            <span className="size-3 animate-spin rounded-full border-2 border-signal border-t-transparent" />
            Loading map data
          </div>
        </div>
      ) : null}
    </div>
  );
}
