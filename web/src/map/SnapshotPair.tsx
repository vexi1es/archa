// Before / after snapshots (brief §3.2 item 4): two small, non-interactive MapLibre maps side by side
// with the truecolor_2018 and truecolor_2025 tiles named in meta.layers.
// - The same integer zoom and the same centre (polygon centroid) on both.
// - Nearest-neighbour resampling: with linear filtering 1–2 px linear cuts disappear.
// - No brightness/contrast paint: the tiles carry one colour stretch for both years.
// - The patch outline on top: Signal Lime, 2 px, no fill.
// - Sensor, dates and CRS written under the pair (jury rule).
// The two map instances live as long as the card; a new patch only re-aims them.
import { useEffect, useMemo, useRef, useState } from 'react';
import { ImageOff } from 'lucide-react';
import { Map as MlMap, type GeoJSONSource, type StyleSpecification } from 'maplibre-gl';
import type * as GeoJSON from 'geojson';
import { useMeta } from '@/api/client';
import type { LayerInfo, Meta } from '@/api/types';
import { snapshotCaption } from '@/components/card/text';
import { EmptyState, ErrorState } from '@/components/States';
import { Skeleton } from '@/components/ui/skeleton';
import { BRAND } from '@/lib/colors';
import { geometryBBox, polygonCentroid, type AreaGeometry } from '@/lib/geo';

const MIN_ZOOM = 12;
const MAX_ZOOM = 16;
/** Share of the frame kept free around the outline, on each side. */
const MARGIN = 0.18;
/** Sentinel-2 is 10 m: deeper zooms over-zoom z14 tiles (same rule as the main map). */
const S2_MAXZOOM = 14;
/** MapLibre zoom levels are based on 512-px tiles. */
const WORLD_PX = 512;

// MapLibre needs absolute tile URLs; `new URL()` would percent-encode the {z}/{x}/{y} braces.
const tileUrl = (t: string) => (t.startsWith('/') ? window.location.origin + t : t);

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

export function SnapshotPair({ geometry, patchId }: { geometry: AreaGeometry; patchId: string }) {
  const meta = useMeta();

  if (meta.isPending) {
    return (
      <div role="status" aria-live="polite">
        <span className="sr-only">Loading snapshots</span>
        <div className="grid grid-cols-2 gap-2">
          <Skeleton className="aspect-square rounded-md bg-ivory/[0.06]" />
          <Skeleton className="aspect-square rounded-md bg-ivory/[0.06]" />
        </div>
        <Skeleton className="mt-2 h-3.5 w-3/4 rounded-md bg-ivory/[0.06]" />
      </div>
    );
  }
  if (meta.isError) {
    return <ErrorState error={meta.error} onRetry={() => void meta.refetch()} title="Couldn't load the snapshots" />;
  }

  const { before, after } = truecolorPair(meta.data);
  if (!before || !after) {
    const missing = [before ? null : 'before', after ? null : 'after'].filter(Boolean).join(' and ');
    return (
      <EmptyState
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

  // Frame width in CSS px (both frames are equal). 0 while a hidden screen holds the card: keep the last.
  useEffect(() => {
    const frame = gridRef.current?.firstElementChild;
    if (!(frame instanceof HTMLElement)) return;
    const measure = () => {
      const w = Math.round(frame.clientWidth);
      if (w > 0) setSize((s) => (s === w ? s : w));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(frame);
    return () => ro.disconnect();
  }, []);

  const view = useMemo(() => snapshotView(geometry, size || 160), [geometry, size]);

  return (
    <figure className="m-0">
      <div ref={gridRef} className="grid grid-cols-2 gap-2">
        <SnapshotFrame layer={before} geometry={geometry} view={view} patchId={patchId} />
        <SnapshotFrame layer={after} geometry={geometry} view={view} patchId={patchId} />
      </div>
      {caption.length ? (
        // Parts never break inside; the CRS may move to a second line on a narrow panel instead of being cut.
        <figcaption className="mt-2 flex flex-wrap gap-x-[0.3em] text-[11.5px] leading-4 text-satellite">
          {caption.map((part, i) => (
            <span key={i} className="whitespace-nowrap">
              {part}
              {i < caption.length - 1 ? ',' : ''}
            </span>
          ))}
        </figcaption>
      ) : null}
    </figure>
  );
}

function outline(g: AreaGeometry): GeoJSON.Feature<AreaGeometry> {
  return { type: 'Feature', geometry: g, properties: {} };
}

function snapshotStyle(tiles: string, attribution: string | undefined, g: AreaGeometry): StyleSpecification {
  return {
    version: 8,
    sources: {
      imagery: { type: 'raster', tiles: [tiles], tileSize: 256, maxzoom: S2_MAXZOOM, attribution },
      patch: { type: 'geojson', data: outline(g) },
    },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': BRAND.obsidian } },
      {
        id: 'imagery',
        type: 'raster',
        source: 'imagery',
        // no raster-brightness/contrast/saturation: one colour stretch for both years
        paint: { 'raster-resampling': 'nearest', 'raster-fade-duration': 0 },
      },
      {
        id: 'outline',
        type: 'line',
        source: 'patch',
        layout: { 'line-join': 'round' },
        paint: { 'line-color': BRAND.signal, 'line-width': 2 },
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
  const url = tileUrl(layer.tiles);
  const attribution = layer.attribution;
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

  // One map per frame, created once (again only if the layer's tile URL changes), removed on unmount.
  useEffect(() => {
    const container = boxRef.current;
    if (!container) return;
    const t = target.current;
    const map = new MlMap({
      container,
      style: snapshotStyle(url, attribution, t.geometry),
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
  }, [url, attribution]);

  return (
    <div
      role="img"
      aria-label={`True-colour image ${label} around patch ${patchId}`}
      className="relative aspect-square overflow-hidden rounded-md border bg-obsidian"
    >
      {/* maplibre-gl.css sets .maplibregl-map { position: relative } unlayered, which beats Tailwind's
          layered `absolute`; inline styles win over both. */}
      <div ref={boxRef} style={{ position: 'absolute', inset: 0 }} />
      <span className="num pointer-events-none absolute top-1.5 left-1.5 rounded-[5px] bg-obsidian/80 px-1.5 text-[11px] leading-[18px] font-semibold text-ivory">
        {label}
      </span>
      {noImagery ? (
        <div className="pointer-events-none absolute inset-0 grid place-items-center p-2">
          <span className="flex items-center gap-1.5 rounded-md bg-obsidian/85 px-2 py-1 text-[11.5px] text-satellite">
            <ImageOff className="size-3.5 shrink-0" aria-hidden />
            No imagery here
          </span>
        </div>
      ) : null}
    </div>
  );
}
