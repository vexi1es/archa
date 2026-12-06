// Before / after satellite pictures (brief §3.2 item 4, SPEC v2 §4 E): the truecolor_2018 and truecolor_2025
// tiles named in meta.layers, side by side in two equal rounded frames.
// - The same integer zoom and the same centre (polygon centroid) on both.
// - No brightness/contrast change: the tiles carry one colour stretch for both years.
// - The site drawn as on the deck, outline only: a 2 px lime edge with fine ink dashes, which stays visible on
//   dark forest and on bright bare ground alike. No fill: the ground inside is the evidence (audit F-23).
// - Tiles fade in over 150 ms instead of popping in; under them an earth-coloured ground (team, round 5), so a
//   hole in the composite reads as shade, not as a pale block.
// - The year of each frame in a small black pill; sensor, dates and CRS written under the pair (jury rule):
//   "Sentinel-2 L1C, Jul–Aug 2018 / 2025 · EPSG:32642".
// - A frame whose tiles are all missing says so in the middle, with the map's own words: "No picture at this
//   zoom" when the server has none of them cached, "No picture here" when every tile failed.
// Drawn without WebGL (team, round 5): each frame is a few cached tile <img>s placed by CSS plus an SVG outline.
// No MapLibre map per card (two WebGL contexts per opened card leaked GPU memory and cost a long frame on every
// open).
import { useEffect, useMemo, useRef, useState } from 'react';
import { ImageOff } from 'lucide-react';
import { useMeta } from '@/api/client';
import type { LayerInfo, Meta } from '@/api/types';
import { snapshotCaption } from '@/components/card/text';
import { EmptyState, ErrorState } from '@/components/States';
import { Skeleton } from '@/components/ui/skeleton';
import { BRAND } from '@/lib/colors';
import { geometryBBox, polygonCentroid, type AreaGeometry } from '@/lib/geo';
import { PICTURE_MAXZOOM, tileUrl } from '@/map/layers';

/** The CRS of the areas, when meta does not name it (the project's UTM 42N, as on the map caption). */
const DEFAULT_CRS = 'EPSG:32642';
/** Earth-coloured ground under the tiles (team, round 5). */
const EARTH = '#7a6a55';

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

/** The CRS for the caption: meta.sensor.area_crs, else the EPSG code in meta.sensor.caption, else the project's. */
function crsOf(meta: Meta): string {
  const named = typeof meta.sensor?.area_crs === 'string' ? meta.sensor.area_crs.trim() : '';
  if (named) return named;
  const inCaption = /EPSG:\s?\d{4,5}/i.exec(String(meta.sensor?.caption ?? ''))?.[0];
  return inCaption ? inCaption.replace(/\s/g, '').toUpperCase() : DEFAULT_CRS;
}

/**
 * The pair's exact box without the pictures: two square frames and a caption line of the caption's height.
 * Shown while meta loads, and by the card until its slide and the map flight are over.
 */
export function SnapshotSkeleton({ label = 'Loading pictures' }: { label?: string }) {
  return (
    <div role="status" aria-live="polite" className="m-0">
      <span className="sr-only">{label}</span>
      <div className="grid grid-cols-2 gap-2">
        <Skeleton className="aspect-square rounded-xl bg-surface-3/70" />
        <Skeleton className="aspect-square rounded-xl bg-surface-3/70" style={{ animationDelay: '110ms' }} />
      </div>
      {/* same height as the figcaption: text-caption (16 px line) after mt-2 */}
      <div className="mt-2 flex h-4 items-center">
        <Skeleton className="h-3 w-3/5 rounded-full bg-surface-3/70" style={{ animationDelay: '220ms' }} />
      </div>
    </div>
  );
}

export function SnapshotPair({ geometry, patchId }: { geometry: AreaGeometry; patchId: string }) {
  const meta = useMeta();

  if (meta.isPending) return <SnapshotSkeleton />;
  if (meta.isError) {
    return <ErrorState error={meta.error} onRetry={() => void meta.refetch()} title="Couldn't load the pictures" />;
  }

  const { before, after } = truecolorPair(meta.data);
  if (!before || !after) {
    const missing = [before ? null : 'before', after ? null : 'after'].filter(Boolean).join(' and ');
    return (
      <EmptyState
        sketch="satellite"
        title="No pictures"
        reason={`This run lists no satellite picture for the ${missing} year, so there is nothing to compare.`}
      />
    );
  }

  const years = [yearOf(before.id), yearOf(after.id)].filter(Number.isFinite);
  const parts = snapshotCaption(meta.data.sensor, years);
  // "Sentinel-2 L1C, Jul–Aug 2018 / 2025 · EPSG:32642"
  const caption = parts.length ? `${parts.join(', ')} · ${crsOf(meta.data)}` : '';
  return <SnapshotFrames before={before} after={after} caption={caption} geometry={geometry} patchId={patchId} />;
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
  caption: string;
  geometry: AreaGeometry;
  patchId: string;
}) {
  const gridRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(0);

  // Frame width in CSS px (both frames are equal). 0 while a hidden screen holds the card: keep the last.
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

  return (
    <figure className="m-0">
      <div ref={gridRef} className="grid grid-cols-2 gap-2">
        <SnapshotFrame layer={before} geometry={geometry} view={view} patchId={patchId} />
        <SnapshotFrame layer={after} geometry={geometry} view={view} patchId={patchId} />
      </div>
      {caption ? (
        // one line; the full text is in the title if a narrow panel cuts it
        <figcaption className="line mt-2 text-caption text-ink-3 tabular-nums" title={caption}>
          {caption}
        </figcaption>
      ) : null}
    </figure>
  );
}

/** Outer rings of the outline, in lon/lat. */
function rings(g: AreaGeometry): number[][][] {
  return g.type === 'Polygon' ? [g.coordinates[0]] : g.coordinates.map((p) => p[0]);
}

/**
 * True when the server says none of these tiles is on its disk and it cannot fetch them (the same question the
 * main map asks for its "not cached" note). Any other answer, or no answer, is false: the note is a courtesy.
 */
async function allMissing(layerId: string, tiles: number[][]): Promise<boolean> {
  if (!tiles.length) return false;
  try {
    const r = await fetch('/api/tiles/missing', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ layer: layerId, tiles }),
    });
    if (!r.ok) return false;
    const d = (await r.json()) as { missing?: unknown; total?: unknown; live?: unknown };
    return d.live !== true && typeof d.missing === 'number' && typeof d.total === 'number' && d.total > 0 && d.missing >= d.total;
  } catch {
    return false;
  }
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
  const [size, setSize] = useState(0);
  const [state, setState] = useState({ key: '', loaded: 0, failed: 0 });
  /** plan key the server answered "none cached" for */
  const [uncached, setUncached] = useState('');
  const year = yearOf(layer.id);
  const label = Number.isFinite(year) ? String(year) : layer.title;

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const measure = () => {
      const w = Math.round(el.clientWidth);
      if (w > 0) setSize((x) => (x === w ? x : w));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // view.zoom counts 512-px tiles; the server's tiles are 256 px, so one level deeper, at most the picture's maxzoom
  const plan = useMemo(() => {
    if (!size) return null;
    const want = view.zoom + 1;
    const tz = Math.min(PICTURE_MAXZOOM, Math.max(0, Math.round(want)));
    const k = 2 ** (want - tz); // > 1 when magnifying past the last tile level
    const n = 2 ** tz;
    const cx = mercX(view.center[0]) * n * 256;
    const cy = mercY(view.center[1]) * n * 256;
    const half = size / 2 / k;
    const x0 = Math.floor((cx - half) / 256);
    const x1 = Math.floor((cx + half) / 256);
    const y0 = Math.floor((cy - half) / 256);
    const y1 = Math.floor((cy + half) / 256);
    const tpl = tileUrl(layer.tiles);
    const tiles: { key: string; zxy: number[]; url: string; left: number; top: number }[] = [];
    for (let x = x0; x <= x1; x++)
      for (let y = y0; y <= y1; y++) {
        if (x < 0 || y < 0 || x >= n || y >= n) continue;
        tiles.push({
          key: `${tz}/${x}/${y}`,
          zxy: [tz, x, y],
          url: tpl.replace('{z}', String(tz)).replace('{x}', String(x)).replace('{y}', String(y)),
          // whole pixels, and tiles 1 px larger below: fractional edges drew a light line where tiles meet
          left: Math.floor((x * 256 - cx) * k + size / 2),
          top: Math.floor((y * 256 - cy) * k + size / 2),
        });
      }
    const px = (c: number[]) => [(mercX(c[0]) * n * 256 - cx) * k + size / 2, (mercY(c[1]) * n * 256 - cy) * k + size / 2];
    const d = rings(geometry)
      .map((r) => r.map((c, i) => `${i ? 'L' : 'M'}${px(c).map((v) => v.toFixed(1)).join(' ')}`).join('') + 'Z')
      .join('');
    return { tiles, tile: Math.ceil(256 * k) + 1, d, key: `${layer.id}|${tz}|${x0},${y0}|${patchId}` };
  }, [size, view, layer, geometry, patchId]);

  const key = plan?.key ?? '';
  const total = plan?.tiles.length ?? 0;
  const count = (kind: 'loaded' | 'failed') => () =>
    setState((st) => (st.key === key ? { ...st, [kind]: st[kind] + 1 } : { key, loaded: 0, failed: 0, [kind]: 1 }));
  const failed = state.key === key ? state.failed : 0;

  // An empty answer for a missing tile is not an error to the <img>: ask the server once per view, as the map does.
  const layerId = layer.id;
  const zxy = useMemo(() => plan?.tiles.map((t) => t.zxy) ?? [], [plan]);
  useEffect(() => {
    if (!key || !zxy.length) return;
    let alive = true;
    void allMissing(layerId, zxy).then((none) => {
      if (alive) setUncached((u) => (none ? key : u === key ? '' : u));
    });
    return () => {
      alive = false;
    };
  }, [key, zxy, layerId]);

  const noImagery: null | 'here' | 'zoom' = total > 0 && failed >= total ? 'here' : key && uncached === key ? 'zoom' : null;

  return (
    <div
      ref={boxRef}
      role="img"
      aria-label={`Satellite picture, summer ${label}, around site ${patchId}`}
      data-snapshot-map
      className="relative aspect-square overflow-hidden rounded-xl"
      style={{ backgroundColor: EARTH }}
    >
      {plan
        ? plan.tiles.map((t) => (
            <img
              key={t.key}
              src={t.url}
              alt=""
              draggable={false}
              decoding="async"
              onLoad={count('loaded')}
              onError={(e) => {
                // a broken <img> still draws its edge: hide it, so a missing tile leaves only the ground colour
                e.currentTarget.style.visibility = 'hidden';
                count('failed')();
              }}
              className="pointer-events-none absolute max-w-none animate-in fade-in-0 duration-150 select-none"
              style={{ left: t.left, top: t.top, width: plan.tile, height: plan.tile }}
            />
          ))
        : null}
      {plan ? (
        <svg className="pointer-events-none absolute inset-0" width={size} height={size} aria-hidden>
          {/* outline only, as on the deck: a 2 px lime edge under fine ink dashes; the ground inside is the evidence */}
          <path d={plan.d} fill="none" stroke={BRAND.signal} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          <path d={plan.d} fill="none" stroke={BRAND.obsidian} strokeWidth={1} strokeDasharray="2.4 1.8" strokeLinejoin="round" />
        </svg>
      ) : null}
      <span className="num pointer-events-none absolute top-2 left-2 flex h-5 items-center rounded-full bg-ink px-2 text-caption font-semibold whitespace-nowrap text-bg">
        {label}
      </span>
      {noImagery ? (
        <div className="pointer-events-none absolute inset-0 grid place-items-center p-2">
          <span className="elev-1 flex max-w-full flex-col items-center gap-1 rounded-lg px-2.5 py-1.5 text-center text-caption text-ink-2">
            <ImageOff className="size-3.5 shrink-0 text-ink-3" aria-hidden />
            {noImagery === 'zoom' ? 'No picture at this zoom' : 'No picture here'}
          </span>
        </div>
      ) : null}
    </div>
  );
}
