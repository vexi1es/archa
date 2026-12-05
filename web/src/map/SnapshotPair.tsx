// Before / after snapshots (brief §3.2 item 4): two small, non-interactive MapLibre maps side by side
// with the truecolor_2018 and truecolor_2025 tiles named in meta.layers, in a sage frame like the deck's maps.
// - The same integer zoom and the same centre (polygon centroid) on both.
// - Nearest-neighbour resampling: with linear filtering 1–2 px linear cuts disappear.
// - No brightness/contrast paint: the tiles carry one colour stretch for both years.
// - The patch drawn as on the deck, outline only: a lime edge with ink dashes, which stays visible on dark forest
//   and on bright bare ground alike. No fill: the ground inside is the evidence (audit F-23).
// - Tiles fade in over 150 ms instead of popping in.
// - The year of each frame in a small black pill; sensor and dates written under the pair (jury rule).
// The two map instances live as long as the card; a new patch only re-aims them.
import { useEffect, useMemo, useRef, useState } from 'react';
import { ImageOff } from 'lucide-react';
import { Map as MlMap, type GeoJSONSource, type RasterSourceSpecification, type StyleSpecification } from 'maplibre-gl';
import type * as GeoJSON from 'geojson';
import { useMeta } from '@/api/client';
import type { LayerInfo, Meta } from '@/api/types';
import { snapshotCaption } from '@/components/card/text';
import { EmptyState, ErrorState } from '@/components/States';
import { Skeleton } from '@/components/ui/skeleton';
import { BRAND } from '@/lib/colors';
import { geometryBBox, polygonCentroid, type AreaGeometry } from '@/lib/geo';
import { rasterSource } from '@/map/layers';

/** Literal palette for MapLibre paint (twins of the index.css tokens). */
const SAGE = '#e3e9e0';
/** No wash over the patch: the outline finds it, and the ground inside stays as the sensor saw it. */
const PATCH_FILL_OPACITY = 0;
/** Tiles fade in instead of popping in. */
const RASTER_FADE_MS = 150;

const MIN_ZOOM = 12;
const MAX_ZOOM = 16;
/** Share of the frame kept free around the outline, on each side. */
const MARGIN = 0.18;
/** MapLibre zoom levels are based on 512-px tiles. */
const WORLD_PX = 512;

export interface SnapshotView {
  center: [number, number];
  zoom: number;
}

const mercX = (lon: number) => (lon + 180) / 360;
function mercY(lat: number): number {
  const s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
}

/**
 * Centre and zoom shared by both frames: the outline, centred on its centroid, fits a square frame of
 * `sizePx` with MARGIN free on each side; the zoom is floored to an integer and clamped to 12–16.
 */
export function snapshotView(g: AreaGeometry, sizePx: number): SnapshotView {
  const center = polygonCentroid(g);
  const [w, s, e, n] = geometryBBox(g);
  const cx = mercX(center[0]);
  const cy = mercY(center[1]);
  // half extents around the centroid (not the bbox centre), so nothing is cut off
  const hx = Math.max(Math.abs(cx - mercX(w)), Math.abs(mercX(e) - cx));
  const hy = Math.max(Math.abs(cy - mercY(n)), Math.abs(mercY(s) - cy));
  const free = Math.max(16, sizePx * (1 - 2 * MARGIN));
  const fit = (half: number) => (half > 0 ? Math.log2(free / (WORLD_PX * 2 * half)) : Infinity);
  const z = Math.floor(Math.min(fit(hx), fit(hy)));
  return { center, zoom: Number.isFinite(z) ? Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z)) : MAX_ZOOM };
}

const yearOf = (id: string): number => Number(/_(\d{4})$/.exec(id)?.[1] ?? Number.NaN);

/** truecolor_<base year> and truecolor_<last loss year>, i.e. truecolor_2018 and truecolor_2025. */
function truecolorPair(meta: Meta): { before: LayerInfo | null; after: LayerInfo | null } {
  const layers = meta.layers ?? [];
  const base = meta.years?.base ?? 2018;
  const last = meta.years?.loss?.length ? Math.max(...meta.years.loss) : 2025;
  const pick = (year: number, fallback: string) =>
    layers.find((l) => l.id === `truecolor_${year}`) ?? layers.find((l) => l.id === fallback) ?? null;
  return { before: pick(base, 'truecolor_2018'), after: pick(last, 'truecolor_2025') };
}

/**
 * The pair's exact box without the two WebGL maps: the same frame, two square tiles and a caption line of the
 * caption's height. Shown while meta loads, and by the card until its slide and the map flight are over.
 */
export function SnapshotSkeleton({ label = 'Loading snapshots' }: { label?: string }) {
  return (
    <div role="status" aria-live="polite" className="m-0 rounded-2xl bg-sage p-2">
      <span className="sr-only">{label}</span>
      <div className="grid grid-cols-2 gap-2">
        <Skeleton className="aspect-square rounded-xl bg-sage-2" />
        <Skeleton className="aspect-square rounded-xl bg-sage-2" style={{ animationDelay: '110ms' }} />
      </div>
      {/* same height as the figcaption: leading-4 inside mt-2 / mb-0.5 */}
      <div className="mx-1 mt-2 mb-0.5 flex h-4 items-center">
        <Skeleton className="h-3 w-3/5 rounded-full bg-sage-2" style={{ animationDelay: '220ms' }} />
      </div>
    </div>
  );
}

export function SnapshotPair({ geometry, patchId }: { geometry: AreaGeometry; patchId: string }) {
  const meta = useMeta();

  if (meta.isPending) return <SnapshotSkeleton />;
  if (meta.isError) {
    return <ErrorState error={meta.error} onRetry={() => void meta.refetch()} title="Couldn't load the snapshots" />;
  }

  const { before, after } = truecolorPair(meta.data);
  if (!before || !after) {
    const missing = [before ? null : 'before', after ? null : 'after'].filter(Boolean).join(' and ');
    return (
      <EmptyState
        sketch="satellite"
        title="No snapshots"
        reason={`This run lists no true-colour imagery for the ${missing} year, so there is nothing to compare.`}
      />
    );
  }

  const years = [yearOf(before.id), yearOf(after.id)].filter(Number.isFinite);
  return (
    <SnapshotFrames
      before={before}
      after={after}
      caption={snapshotCaption(meta.data.sensor, years)}
      geometry={geometry}
      patchId={patchId}
    />
  );
}

function SnapshotFrames({
  before,
  after,
  caption,
  geometry,
  patchId,
}: {
  before: LayerInfo;
  after: LayerInfo;
  caption: string[];
  geometry: AreaGeometry;
  patchId: string;
}) {
  const gridRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(0);

  // Map width in CSS px (both maps are equal). 0 while a hidden screen holds the card: keep the last.
  useEffect(() => {
    const box = gridRef.current?.querySelector('[data-snapshot-map]');
    if (!(box instanceof HTMLElement)) return;
    const measure = () => {
      const w = Math.round(box.clientWidth);
      if (w > 0) setSize((s) => (s === w ? s : w));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(box);
    return () => ro.disconnect();
  }, []);

  const view = useMemo(() => snapshotView(geometry, size || 160), [geometry, size]);
  // "Sentinel-2 L1C, Jul–Aug 2018 / 2025": one line; the full text is in the title if a narrow panel cuts it
  const text = caption.join(', ');

  return (
    <figure className="m-0 rounded-2xl bg-sage p-2">
      <div ref={gridRef} className="grid grid-cols-2 gap-2">
        <SnapshotFrame layer={before} geometry={geometry} view={view} patchId={patchId} />
        <SnapshotFrame layer={after} geometry={geometry} view={view} patchId={patchId} />
      </div>
      {text ? (
        <figcaption className="num line mx-1 mt-2 mb-0.5 text-[11px] leading-4 text-ink-3" title={text}>
          {text}
        </figcaption>
      ) : null}
    </figure>
  );
}

function outline(g: AreaGeometry): GeoJSON.Feature<AreaGeometry> {
  return { type: 'Feature', geometry: g, properties: {} };
}

function snapshotStyle(imagery: RasterSourceSpecification, g: AreaGeometry): StyleSpecification {
  return {
    version: 8,
    sources: {
      imagery, // the layer's own tileSize, zoom range and bounds, as on the main map
      patch: { type: 'geojson', data: outline(g) },
    },
    layers: [
      // light ground where there are no tiles, like the deck's map panels
      { id: 'bg', type: 'background', paint: { 'background-color': SAGE } },
      {
        id: 'imagery',
        type: 'raster',
        source: 'imagery',
        // no raster-brightness/contrast/saturation: one colour stretch for both years
        paint: { 'raster-resampling': 'nearest', 'raster-fade-duration': RASTER_FADE_MS },
      },
      {
        id: 'patch-fill',
        type: 'fill',
        source: 'patch',
        paint: { 'fill-color': BRAND.signal, 'fill-opacity': PATCH_FILL_OPACITY },
      },
      {
        id: 'patch-edge',
        type: 'line',
        source: 'patch',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': BRAND.signal, 'line-width': 2.75 },
      },
      {
        id: 'outline',
        type: 'line',
        source: 'patch',
        layout: { 'line-join': 'round' },
        paint: { 'line-color': BRAND.obsidian, 'line-width': 1.5, 'line-dasharray': [2.4, 1.8] },
      },
    ],
  };
}

function aim(map: MlMap, geometry: AreaGeometry, view: SnapshotView) {
  map.jumpTo({ center: view.center, zoom: view.zoom });
  // undefined until the style has loaded; the 'load' handler aims again then
  map.getSource<GeoJSONSource>('patch')?.setData(outline(geometry)).catch(() => {});
}

function SnapshotFrame({
  layer,
  geometry,
  view,
  patchId,
}: {
  layer: LayerInfo;
  geometry: AreaGeometry;
  view: SnapshotView;
  patchId: string;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const target = useRef({ geometry, view });
  const tiles = useRef({ loaded: 0, failed: 0 });
  const [noImagery, setNoImagery] = useState(false);
  // A string key, so a meta refetch with the same layer does not rebuild the map.
  const sourceKey = JSON.stringify(rasterSource(layer));
  const year = yearOf(layer.id);
  const label = Number.isFinite(year) ? String(year) : layer.title;

  // Re-aim on a new patch or frame size. Declared before the create effect,
  // so the first map is built straight on the current target.
  useEffect(() => {
    target.current = { geometry, view };
    const map = mapRef.current;
    if (!map) return;
    tiles.current = { loaded: 0, failed: 0 };
    aim(map, geometry, view);
  }, [geometry, view]);

  // One map per frame, created once (again only if the layer's tile source changes), removed on unmount.
  useEffect(() => {
    const container = boxRef.current;
    if (!container) return;
    const t = target.current;
    const map = new MlMap({
      container,
      style: snapshotStyle(JSON.parse(sourceKey) as RasterSourceSpecification, t.geometry),
      center: t.view.center,
      zoom: t.view.zoom,
      interactive: false,
      attributionControl: false,
      fadeDuration: 0,
      renderWorldCopies: false,
    });
    mapRef.current = map;
    tiles.current = { loaded: 0, failed: 0 };

    // The patch may have changed while the style was loading.
    map.on('load', () => aim(map, target.current.geometry, target.current.view));
    // "No imagery here" only when every tile of the current view failed (e.g. outside the tiled area).
    map.on('sourcedata', (e) => {
      if (e.sourceId === 'imagery' && e.tile) tiles.current.loaded += 1;
    });
    map.on('error', (e) => {
      // A listener also keeps MapLibre from printing every missing tile as a console error.
      if ((e as unknown as { sourceId?: string }).sourceId === 'imagery') tiles.current.failed += 1;
      else console.warn('Snapshot map:', e.error?.message);
    });
    map.on('idle', () => setNoImagery(tiles.current.failed > 0 && tiles.current.loaded === 0));

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, [sourceKey]);

  return (
    <div
      role="img"
      aria-label={`True-colour image ${label} around patch ${patchId}`}
      data-snapshot-map
      className="relative aspect-square overflow-hidden rounded-xl bg-sage-2"
    >
      {/* maplibre-gl.css sets .maplibregl-map { position: relative } unlayered, which beats Tailwind's
          layered `absolute`; inline styles win over both. */}
      <div ref={boxRef} style={{ position: 'absolute', inset: 0 }} />
      <span className="num pointer-events-none absolute top-2 left-2 rounded-full bg-ink px-2 text-[11px] leading-5 font-semibold whitespace-nowrap text-ivory">
        {label}
      </span>
      {noImagery ? (
        <div className="pointer-events-none absolute inset-0 grid place-items-center p-1.5">
          <span className="flex max-w-full items-center gap-1 rounded-full bg-paper/90 px-2 py-0.5 text-[11px] leading-4 font-semibold whitespace-nowrap text-ink-2">
            <ImageOff className="size-3 shrink-0" aria-hidden />
            <span className="line">No imagery here</span>
          </span>
        </div>
      ) : null}
    </div>
  );
}
