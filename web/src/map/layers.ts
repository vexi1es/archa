// Helpers for meta.layers (brief §4): the layer list and legends come from the server.
import type { RasterSourceSpecification } from 'maplibre-gl';
import type { LayerInfo, LegendItem, Meta } from '@/api/types';

/** True-colour layers are backgrounds (one at a time); everything else is an overlay. */
export const isBasemap = (l: Pick<LayerInfo, 'id'>) => l.id.startsWith('truecolor');

/** truecolor_2025 when the server has it, else the first true-colour layer. */
export function defaultBasemap(meta: Meta | undefined): string | null {
  const ids = meta?.layers.filter(isBasemap).map((l) => l.id) ?? [];
  return ids.includes('truecolor_2025') ? 'truecolor_2025' : (ids[0] ?? null);
}

/**
 * Absolute tile URL template (brief v1.1 §5.3: `new URL(tiles, location.origin).href`). `new URL()` percent-encodes
 * the {z}/{x}/{y} braces, and MapLibre would then never fill them in, so they are put back.
 */
export function tileUrl(t: string): string {
  try {
    return new URL(t, window.location.origin).href.replace(/%7B/gi, '{').replace(/%7D/gi, '}');
  } catch {
    return t;
  }
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
/** Sentinel-2 is 10 m: past z14 MapLibre over-zooms instead of asking for tiles, unless the layer says otherwise. */
const DEFAULT_MAXZOOM = 14;
export const OVERLAY_MAXZOOM = 15;
export const PICTURE_MAXZOOM = 15;
/** Closest camera on a site: the 10 m picture still holds; the outline keeps the smallest sites findable. */
export const SITE_MAX_ZOOM = 14.8;

/** Raster source of a meta layer with its own tileSize, zoom range and bounds (brief v1.1 §5.3). */
export function rasterSource(l: LayerInfo): RasterSourceSpecification {
  const src: RasterSourceSpecification = {
    type: 'raster',
    tiles: [tileUrl(l.tiles)],
    tileSize: l.tileSize === 512 ? 512 : 256,
    // overlays are 10 m (Hansen 30 m) masks: past z15 their tiles are only magnified, so MapLibre magnifies z15 itself
    // the true-colour picture is a 10 m composite: z15 tiles magnified look crisper than the server's soft z16 ones
    maxzoom: Math.min(isNum(l.maxzoom) ? l.maxzoom : DEFAULT_MAXZOOM, isBasemap(l) ? PICTURE_MAXZOOM : OVERLAY_MAXZOOM),
    attribution: l.attribution,
  };
  if (isNum(l.minzoom)) src.minzoom = l.minzoom;
  const b = l.bounds;
  if (Array.isArray(b) && b.length === 4 && b.every(isNum) && b[0] < b[2] && b[1] < b[3]) {
    src.bounds = [b[0], b[1], b[2], b[3]];
  }
  return src;
}

/** "No data" is hatched in legends (brief v1.1 §4: `pattern: 'hatch'`): it is not "non-forest". */
export const isHatch = (i: LegendItem) => i.pattern === 'hatch' || /no[\s_-]?data/i.test(`${i.value} ${i.label}`);
/** @deprecated name kept for callers; same as isHatch */
export const isNoData = isHatch;

/** One entry per loss year, e.g. the loss_year raster. */
export const isYearLegend = (items: readonly LegendItem[]) =>
  items.length >= 3 && items.every((i) => /^\d{4}$/.test(i.value));

/**
 * Legends for when /api/meta sends `legend: []`, as `archa serve` does today. They describe the palettes the
 * server bakes into its tiles (server/app.py, TILE_LAYERS); the frontend never recolours tiles. A legend the
 * server does send always wins.
 */
const FALLBACK_LEGENDS: { test: RegExp; kind: LayerInfo['legend_kind']; items: LegendItem[] }[] = [
  {
    test: /^forest_/,
    kind: 'categorical',
    items: [{ value: '1', color: '#1D4738', label: "Green in summer (NDVI ≥ 0.45): the task's minimum, includes meadows" }],
  },
  {
    test: /^dndvi_/,
    kind: 'gradient',
    items: [
      { value: '-0.3', color: '#B2182B', label: '≤ −0.30' },
      { value: '0', color: '#F7F7F7', label: '0' },
      { value: '0.3', color: '#1A9850', label: '≥ +0.30' },
    ],
  },
  { test: /^loss_v3/, kind: 'categorical', items: [{ value: '1', color: '#C8F36A', label: 'Bare for two summers (the map)' }] },
  { test: /^loss_improved/, kind: 'categorical', items: [{ value: '1', color: '#E8A33D', label: 'Woody land, one summer (v2, set aside)' }] },
  { test: /^loss_/, kind: 'categorical', items: [{ value: '1', color: '#87938B', label: 'Greenness drop ≥ 0.15 (task baseline)' }] },
  { test: /^hansen/, kind: 'categorical', items: [{ value: '1', color: '#E8590C', label: 'Hansen loss (world map)' }] },
];

/** The legend to show for a layer: the server's, else the fallback above; `gradient` draws a continuous ramp. */
export function layerLegend(l: LayerInfo): { items: LegendItem[]; kind: LayerInfo['legend_kind'] } {
  if (l.legend?.length) {
    const numeric = l.legend.length >= 3 && l.legend.every((i) => Number.isFinite(Number(i.value)));
    const kind = l.legend_kind ?? (l.id.startsWith('dndvi') && numeric ? 'gradient' : 'categorical');
    return { items: l.legend, kind };
  }
  const f = FALLBACK_LEGENDS.find((x) => x.test.test(l.id));
  return f ? { items: f.items, kind: f.kind } : { items: [], kind: 'categorical' };
}

/** Short names for the map tabs (lead DECISIONS §4); the full title stays in the tab's tooltip and the legend.
 *  The `layer=` ids in links never change (the tour uses them). */
export function shortLayerLabel(id: string): string | null {
  if (id.startsWith('forest_')) return 'Green cover';
  if (id.startsWith('dndvi')) return 'NDVI change';
  if (id === 'loss_v3') return 'Loss map';
  if (id === 'loss_improved') return 'One summer (v2, set aside)';
  if (id.startsWith('loss_')) return 'Greenness drop (task baseline)';
  if (id.startsWith('hansen')) return 'Hansen loss';
  return null;
}

/** One plain sentence per layer for the tab's tooltip (lead DECISIONS §4); null = use layerTitle(). */
export function layerTooltip(id: string): string | null {
  if (id.startsWith('forest_')) return "Summer NDVI ≥ 0.45, the task's minimum forest mask. Includes meadows and fields, so it is not a forest map.";
  if (id.startsWith('dndvi')) return 'Change in greenness (NDVI), summer 2018→2025.';
  if (id === 'loss_v3') return 'Bare for two summers: forest in 2018, not forest in 2024 or 2025. This is the map.';
  if (id === 'loss_improved') return V2_TITLE;
  if (id.startsWith('loss_')) return "The task's baseline: summer NDVI ≥ 0.45 in 2018 and a drop of ≥ 0.15 by 2025.";
  if (id.startsWith('hansen')) return 'Hansen Global Forest Change, loss 2019–2025: a world map built for dense forest.';
  return null;
}

/** The v2 layer in words a person measured (team amendment 19: never "mostly false alarms"). */
const V2_TITLE = 'Candidates on woody land (v2), set aside: 1,678 of 2,299 ha drop only in summer 2025.';

/** A layer's title for the legend and tooltips: the server's, without the "(product)" tag; the NDVI ≥ 0.45
 *  mask called green cover (it is not a forest map); the v2 layer as V2_TITLE. */
export function layerTitle(l: Pick<LayerInfo, 'id' | 'title'>): string {
  if (l.id === 'loss_improved') return V2_TITLE;
  const t = l.title.replace(/\s*\(product\)\s*/i, ' ').trim();
  const year = /^forest_(\d{4})$/.exec(l.id)?.[1];
  return year ? `Green cover ${year}` : t;
}

/** Overlay opacity over the true-colour background, by layer kind. */
export function overlayOpacity(id: string): number {
  if (id.startsWith('forest_')) return 0.7;
  if (id.startsWith('dndvi')) return 0.78;
  if (id.startsWith('loss_')) return 0.95;
  if (id.startsWith('hansen')) return 0.9;
  return 0.85;
}
