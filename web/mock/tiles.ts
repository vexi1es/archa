// DEV ONLY. Procedural PNG tiles for `npm run dev:mock`, drawn from data/raster.json, the mock patches and the
// district outlines. Never part of web/dist: vite.config.ts loads mock/ only when serving in mock mode.
// Node-safe like shared.ts: erasable TypeScript only, relative imports with an explicit .ts extension.
import { zlibSync } from 'fflate';
import type { LayerInfo, LegendItem, PatchFeature } from '../src/api/types.ts';
import {
  bboxesIntersect,
  bumpsNear,
  clamp,
  dndviBackground,
  fbm,
  fillRings,
  forestScore,
  geomBBox,
  hexToRgb,
  holeBBox,
  inHole,
  polygonsOf,
  type AreaGeom,
  type BBox,
  type RasterModel,
} from './shared.ts';

const TILE = 256;
const N = TILE * TILE;

type Rgb = [number, number, number];

interface Shape {
  geom: AreaGeom;
  bbox: BBox;
}

interface PatchShape extends Shape {
  year: number;
  cause: string;
  dNdvi: number;
  hansen: number;
}

export interface TileWorld {
  model: RasterModel;
  layers: Map<string, LayerInfo>;
  /** the districts: like the real assets, every layer is clipped to them */
  aoi: Shape[];
  water: Shape[];
  patches: PatchShape[];
}

/** 200 with a PNG, 204 outside the data (what `archa serve` answers too), 404 for an unknown layer or tile. */
export type TileResult = Uint8Array | 204 | 404;

export function makeTileWorld(
  model: RasterModel,
  layers: readonly LayerInfo[],
  aoi: readonly AreaGeom[],
  water: readonly AreaGeom[],
  patches: readonly PatchFeature[],
): TileWorld {
  const shape = (geom: AreaGeom): Shape => ({ geom, bbox: geomBBox(geom) });
  return {
    model,
    layers: new Map(layers.map((l) => [l.id, l])),
    aoi: aoi.map(shape),
    water: water.map(shape),
    patches: patches.map((f) => ({
      ...shape(f.geometry),
      year: f.properties.year,
      cause: f.properties.presumed_cause,
      dNdvi: f.properties.d_ndvi ?? -0.3,
      hansen: f.properties.hansen_overlap ?? 0,
    })),
  };
}

// ---------------------------------------------------------------- Web Mercator

const worldPx = (z: number): number => TILE * 2 ** z;
const lonToPx = (lon: number, z: number): number => ((lon + 180) / 360) * worldPx(z);
function latToPx(lat: number, z: number): number {
  const s = Math.sin((clamp(lat, -85.05, 85.05) * Math.PI) / 180);
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * worldPx(z);
}
const pxToLon = (x: number, z: number): number => (x / worldPx(z)) * 360 - 180;
const pxToLat = (y: number, z: number): number =>
  (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / worldPx(z)))) * 180) / Math.PI;

/** Burns a polygon into a TILE×TILE grid (pixel centres inside get `value`). */
function burn(out: Uint8Array | Int16Array, geom: AreaGeom, z: number, ox: number, oy: number, value: number): void {
  for (const poly of polygonsOf(geom)) {
    const rings = poly.map((ring) => {
      const a = new Float64Array(ring.length * 2);
      for (let i = 0; i < ring.length; i++) {
        a[2 * i] = lonToPx(ring[i][0], z) - ox;
        a[2 * i + 1] = latToPx(ring[i][1], z) - oy;
      }
      return a;
    });
    fillRings(out, TILE, TILE, rings, value);
  }
}

// ---------------------------------------------------------------- colours

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

function legendRgb(legend: readonly LegendItem[], value: string, fallback: Rgb): Rgb {
  const item = legend.find((i) => i.value === value);
  return (item && hexToRgb(item.color)) || fallback;
}

/** Numeric legend stops for a gradient layer, low to high. */
function gradientStops(legend: readonly LegendItem[]): { v: number; c: Rgb }[] {
  const stops = legend
    .map((i) => ({ v: Number(i.value), c: hexToRgb(i.color) }))
    .filter((s): s is { v: number; c: Rgb } => Number.isFinite(s.v) && s.c !== null)
    .sort((a, b) => a.v - b.v);
  // the server's legends are empty: the UI's fallback legend (map/layers.ts FALLBACK_LEGENDS) describes the tiles
  return stops.length >= 2
    ? stops
    : [
        { v: -0.3, c: [178, 24, 43] },
        { v: 0, c: [247, 247, 247] },
        { v: 0.3, c: [26, 152, 80] },
      ];
}

function gradient(stops: readonly { v: number; c: Rgb }[], v: number): Rgb {
  if (v <= stops[0].v) return stops[0].c;
  for (let i = 1; i < stops.length; i++) {
    if (v <= stops[i].v) return mix(stops[i - 1].c, stops[i].c, (v - stops[i - 1].v) / (stops[i].v - stops[i - 1].v));
  }
  return stops[stops.length - 1].c;
}

/** Stable pseudo-random value in [0, 1) for a ~30 m ground cell (Hansen-like speckle that holds across zooms). */
function cellHash(lon: number, lat: number): number {
  let h = Math.imul(Math.floor(lon * 3700), 0x27d4eb2d) ^ Math.imul(Math.floor(lat * 3700), 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

const FOREST_DEEP: Rgb = [24, 48, 31];
const FOREST_EDGE: Rgb = [54, 82, 48];
const MEADOW: Rgb = [98, 104, 66];
const STEPPE: Rgb = [146, 132, 100];
const WATER: Rgb = [24, 50, 68];
const AFTER: Record<string, Rgb> = {
  logging: [156, 128, 92],
  fire: [58, 50, 46],
  natural_degradation: [132, 120, 80],
};
const LIME: Rgb = [200, 243, 106];

// ---------------------------------------------------------------- tiles

export function renderTile(w: TileWorld, layerId: string, z: number, x: number, y: number): TileResult {
  const layer = w.layers.get(layerId);
  const n = 2 ** z;
  if (!layer || !Number.isInteger(z) || z < 0 || z > 22 || x < 0 || y < 0 || x >= n || y >= n) return 404;

  const ox = x * TILE;
  const oy = y * TILE;
  const bb: BBox = [pxToLon(ox, z), pxToLat(oy + TILE, z), pxToLon(ox + TILE, z), pxToLat(oy, z)];
  if (layer.bounds && !bboxesIntersect(bb, layer.bounds)) return 204;

  const aoi = new Uint8Array(N);
  let inside = false;
  for (const a of w.aoi) {
    if (!bboxesIntersect(a.bbox, bb)) continue;
    burn(aoi, a.geom, z, ox, oy, 1);
    inside = true;
  }
  if (!inside || !aoi.includes(1)) return 204;

  const lon = new Float64Array(TILE);
  const lat = new Float64Array(TILE);
  for (let i = 0; i < TILE; i++) {
    lon[i] = pxToLon(ox + i + 0.5, z);
    lat[i] = pxToLat(oy + i + 0.5, z);
  }

  const near = w.patches.filter((p) => bboxesIntersect(p.bbox, bb));
  const pid = new Int16Array(N); // patch index + 1
  near.forEach((p, i) => burn(pid, p.geom, z, ox, oy, i + 1));

  const water = new Uint8Array(N);
  for (const a of w.water) if (bboxesIntersect(a.bbox, bb)) burn(water, a.geom, z, ox, oy, 1);

  const year = Number(/_(\d{4})$/.exec(layerId)?.[1] ?? 0);
  const thr = w.model.forest.threshold;
  const needScore = /^(truecolor|forest|dndvi|loss_improved|loss_2018)/.test(layerId);
  const score = needScore ? forestScores(w.model, bb, lon, lat, aoi) : null;

  const out = new Uint8Array(N * 4);
  const put = (k: number, c: Rgb, a: number) => {
    out[4 * k] = Math.round(clamp(c[0], 0, 255));
    out[4 * k + 1] = Math.round(clamp(c[1], 0, 255));
    out[4 * k + 2] = Math.round(clamp(c[2], 0, 255));
    out[4 * k + 3] = Math.round(clamp(a, 0, 255));
  };
  const lostBy = (k: number, yr: number): PatchShape | null => {
    const p = pid[k] ? near[pid[k] - 1] : null;
    return p && p.year <= yr ? p : null;
  };

  if (layerId.startsWith('truecolor')) {
    for (let j = 0; j < TILE; j++)
      for (let i = 0; i < TILE; i++) {
        const k = j * TILE + i;
        if (!aoi[k]) continue;
        // ~200 m texture so fields, slopes and clearings read as ground, not as flat fills
        const t = fbm(5501, (lon[i] - 69) * 420, (lat[j] - 40) * 555, 3);
        let c: Rgb;
        if (water[k]) c = mix(WATER, [18, 38, 52], t);
        else if (score && score[k] > thr) c = mix(FOREST_EDGE, FOREST_DEEP, clamp((score[k] - thr) * 6, 0, 1));
        else c = mix(MEADOW, STEPPE, clamp((thr - (score?.[k] ?? 0)) * 3.2, 0, 1) * 0.75 + t * 0.25);
        const lost = water[k] ? null : lostBy(k, year);
        if (lost) c = mix(AFTER[lost.cause] ?? AFTER.logging, c, 0.12);
        const shade = 0.82 + 0.36 * t;
        put(k, [c[0] * shade, c[1] * shade, c[2] * shade], 255);
      }
  } else if (layerId.startsWith('forest')) {
    const forest = legendRgb(layer.legend, '1', [29, 71, 56]);
    const hatch = legendRgb(layer.legend, 'nodata', [135, 147, 139]);
    const holes = w.model.nodata.filter((h) => h.years.includes(year) && bboxesIntersect(holeBBox(h), bb));
    for (let j = 0; j < TILE; j++)
      for (let i = 0; i < TILE; i++) {
        const k = j * TILE + i;
        if (!aoi[k] || water[k]) continue;
        if (holes.some((h) => inHole(h, lon[i], lat[j]))) {
          // "no data" is hatched, never painted as non-forest
          const stripe = (ox + i + oy + j) % 8 < 2;
          put(k, hatch, stripe ? 225 : 36);
        } else if (score && score[k] > thr && !lostBy(k, year)) {
          put(k, forest, 190);
        }
      }
  } else if (layerId.startsWith('loss')) {
    // loss_v3 (the product), loss_improved (v2 candidates) and loss_2018_2025 (NDVI-only baseline), in the colours
    // of the UI's fallback legends. The two earlier versions also mark faint drops in forest: their false alarms.
    const colour = legendRgb(layer.legend, '1', layerId === 'loss_v3' ? LIME : layerId === 'loss_improved' ? [232, 163, 61] : [135, 147, 139]);
    const floor = layerId === 'loss_improved' ? -0.03 : layerId === 'loss_v3' ? -Infinity : -0.02;
    for (let j = 0; j < TILE; j++)
      for (let i = 0; i < TILE; i++) {
        const k = j * TILE + i;
        if (!aoi[k]) continue;
        const alarm = !water[k] && score !== null && score[k] > thr && cellHash(lon[i], lat[j]) < 0.6 && dndviBackground(w.model, lon[i], lat[j]) < floor;
        if (pid[k] || alarm) put(k, colour, 255);
      }
  } else if (layerId.startsWith('dndvi')) {
    const stops = gradientStops(layer.legend);
    for (let j = 0; j < TILE; j++)
      for (let i = 0; i < TILE; i++) {
        const k = j * TILE + i;
        if (!aoi[k] || water[k]) continue;
        const p = pid[k] ? near[pid[k] - 1] : null;
        // outside the patches only forest pixels carry a (faint) change
        const v = p ? p.dNdvi : score && score[k] > thr ? dndviBackground(w.model, lon[i], lat[j]) : NaN;
        if (!Number.isFinite(v) || Math.abs(v) < 0.03) continue;
        put(k, gradient(stops, v), clamp(Math.abs(v) / 0.25, 0.3, 1) * 235);
      }
  } else if (layerId.startsWith('hansen')) {
    const colour = legendRgb(layer.legend, '1', [232, 89, 12]);
    for (let j = 0; j < TILE; j++)
      for (let i = 0; i < TILE; i++) {
        const k = j * TILE + i;
        if (!aoi[k] || !pid[k]) continue;
        const p = near[pid[k] - 1];
        if (p.hansen > 0 && cellHash(lon[i], lat[j]) < p.hansen) put(k, colour, 235);
      }
  } else {
    return 404;
  }

  return encodePng(out, TILE, TILE);
}

/**
 * GET /terrain/{z}/{x}/{y}.png: Terrarium elevation (metres + 32768 = R·256 + G + B/256) for the hillshade and the
 * 3D view, procedural like everything here: ridges rising towards the east. 404 outside z 0–15, as the server.
 */
export function renderTerrain(z: number, x: number, y: number): TileResult {
  const n = 2 ** z;
  if (!Number.isInteger(z) || z < 0 || z > 15 || x < 0 || y < 0 || x >= n || y >= n) return 404;
  const out = new Uint8Array(N * 4);
  for (let j = 0; j < TILE; j++) {
    const lat = pxToLat(y * TILE + j + 0.5, z);
    for (let i = 0; i < TILE; i++) {
      const lon = pxToLon(x * TILE + i + 0.5, z);
      const t = fbm(8803, (lon - 69) * 14, (lat - 40) * 18, 6);
      const v = 300 + 2600 * clamp((lon - 67.9) / 3.4, 0, 1) + 2200 * t * t + 32768;
      const k = 4 * (j * TILE + i);
      out[k] = Math.floor(v / 256);
      out[k + 1] = Math.floor(v) % 256;
      out[k + 2] = 0; // whole metres: a far smaller PNG
      out[k + 3] = 255;
    }
  }
  return encodePng(out, TILE, TILE);
}

function forestScores(m: RasterModel, bb: BBox, lon: Float64Array, lat: Float64Array, aoi: Uint8Array): Float32Array {
  const bumps = bumpsNear(m.bumps, bb);
  const s = new Float32Array(N);
  for (let j = 0; j < TILE; j++)
    for (let i = 0; i < TILE; i++) {
      const k = j * TILE + i;
      if (aoi[k]) s[k] = forestScore(m, lon[i], lat[j], bumps);
    }
  return s;
}

// ---------------------------------------------------------------- PNG (RGBA, 8 bit)

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Uint8Array, start: number, end: number): number {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out, 4, 8 + data.length));
  return out;
}

export function encodePng(rgba: Uint8Array, w: number, h: number): Uint8Array {
  const stride = w * 4;
  const raw = new Uint8Array((stride + 1) * h); // filter byte 0 (none) before every row
  for (let y = 0; y < h; y++) raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w);
  dv.setUint32(4, h);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const parts = [
    Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlibSync(raw, { level: 6 })),
    chunk('IEND', new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
