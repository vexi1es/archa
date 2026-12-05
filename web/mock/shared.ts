// DEV ONLY. Helpers shared by generate.ts (run directly by Node with type stripping) and tiles.ts (loaded by Vite).
// Keep this file Node-safe: erasable TypeScript only (no enums, namespaces, parameter properties),
// no path aliases, relative imports with an explicit .ts extension.
import type * as GeoJSON from 'geojson';

export type Ring = GeoJSON.Position[];
export type AreaGeom = GeoJSON.Polygon | GeoJSON.MultiPolygon;
/** [west, south, east, north] */
export type BBox = [number, number, number, number];

// ---------------------------------------------------------------- random

/** mulberry32: tiny, fast and deterministic for a given seed. */
export class Rng {
  s: number;
  constructor(seed: number) {
    this.s = seed >>> 0;
  }
  next(): number {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    let t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a: number, b: number): number {
    return a + (b - a) * this.next();
  }
  /** integer in [a, b], both ends inclusive */
  int(a: number, b: number): number {
    return a + Math.floor((b - a + 1) * this.next());
  }
  pick<T>(xs: readonly T[]): T {
    return xs[Math.floor(this.next() * xs.length)];
  }
  chance(p: number): boolean {
    return this.next() < p;
  }
  normal(): number {
    let u = 0;
    while (u === 0) u = this.next();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * this.next());
  }
}

export const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);
export const round = (x: number, digits: number): number => {
  const k = 10 ** digits;
  const r = Math.round(x * k) / k;
  return Object.is(r, -0) ? 0 : r;
};

// ---------------------------------------------------------------- geodesy (WGS 84)

const D2R = Math.PI / 180;

/** Metres per degree of latitude at `lat`. */
export function mPerDegLat(lat: number): number {
  const p = lat * D2R;
  return 111132.954 - 559.822 * Math.cos(2 * p) + 1.175 * Math.cos(4 * p);
}

/** Metres per degree of longitude at `lat`. */
export function mPerDegLon(lat: number): number {
  const p = lat * D2R;
  return 111412.84 * Math.cos(p) - 93.5 * Math.cos(3 * p) + 0.118 * Math.cos(5 * p);
}

/** Metric frame around (lon0, lat0) for small shapes: x east, y north, metres. */
export interface LocalFrame {
  lon0: number;
  lat0: number;
  kx: number;
  ky: number;
}
export function localFrame(lon0: number, lat0: number): LocalFrame {
  return { lon0, lat0, kx: mPerDegLon(lat0), ky: mPerDegLat(lat0) };
}
export function toLocal(f: LocalFrame, lon: number, lat: number): [number, number] {
  return [(lon - f.lon0) * f.kx, (lat - f.lat0) * f.ky];
}
export function fromLocal(f: LocalFrame, x: number, y: number): [number, number] {
  return [f.lon0 + x / f.kx, f.lat0 + y / f.ky];
}

export function polygonsOf(g: AreaGeom): Ring[][] {
  return g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
}

/**
 * Signed area in m² of a lon/lat ring, in a local equal-area (sinusoidal-type) frame:
 * x = Δlon · (metres per degree of longitude at the vertex latitude), y = meridian arc from the first vertex.
 * Within ~0.01 % of the ellipsoidal area for patch-sized rings; the UTM 42N area differs by < 0.1 %.
 */
export function ringAreaM2(ring: Ring): number {
  const n = ring.length;
  if (n < 3) return 0;
  const lon0 = ring[0][0];
  const lat0 = ring[0][1];
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const [lon, lat] = ring[i];
    xs[i] = (lon - lon0) * mPerDegLon(lat);
    ys[i] = (lat - lat0) * mPerDegLat((lat + lat0) / 2);
  }
  let a = 0;
  for (let i = 0, j = n - 1; i < n; j = i++) a += xs[j] * ys[i] - xs[i] * ys[j];
  return a / 2;
}

/** Area in m²: outer rings minus holes. */
export function geomAreaM2(g: AreaGeom): number {
  let a = 0;
  for (const p of polygonsOf(g)) {
    a += Math.abs(ringAreaM2(p[0]));
    for (let k = 1; k < p.length; k++) a -= Math.abs(ringAreaM2(p[k]));
  }
  return a;
}

export function geomBBox(g: AreaGeom): BBox {
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  for (const p of polygonsOf(g))
    for (const r of p)
      for (const c of r) {
        if (c[0] < w) w = c[0];
        if (c[0] > e) e = c[0];
        if (c[1] < s) s = c[1];
        if (c[1] > n) n = c[1];
      }
  return [w, s, e, n];
}

export function bboxUnion(a: BBox, b: BBox): BBox {
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
}

export function bboxesIntersect(a: BBox, b: BBox): boolean {
  return a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
}

export function pointInRing(x: number, y: number, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function pointInGeom(lon: number, lat: number, g: AreaGeom): boolean {
  for (const p of polygonsOf(g)) {
    if (!pointInRing(lon, lat, p[0])) continue;
    let inHole = false;
    for (let k = 1; k < p.length && !inHole; k++) inHole = pointInRing(lon, lat, p[k]);
    if (!inHole) return true;
  }
  return false;
}

/** Distance in metres from a point to the nearest edge of a geometry (inside or outside). */
export function distToBoundaryM(lon: number, lat: number, g: AreaGeom): number {
  const kx = mPerDegLon(lat);
  const ky = mPerDegLat(lat);
  let best = Infinity;
  for (const p of polygonsOf(g))
    for (const r of p)
      for (let i = 1; i < r.length; i++) {
        const ax = (r[i - 1][0] - lon) * kx;
        const ay = (r[i - 1][1] - lat) * ky;
        const bx = (r[i][0] - lon) * kx;
        const by = (r[i][1] - lat) * ky;
        const dx = bx - ax;
        const dy = by - ay;
        const len2 = dx * dx + dy * dy;
        const t = len2 > 0 ? clamp(-(ax * dx + ay * dy) / len2, 0, 1) : 0;
        const cx = ax + t * dx;
        const cy = ay + t * dy;
        const d = cx * cx + cy * cy;
        if (d < best) best = d;
      }
  return Math.sqrt(best);
}

/**
 * Area-weighted planar centroid [lon, lat] of the outer rings.
 * Same formula as src/lib/geo.ts `polygonCentroid`, so the generator and the UI agree on patch centres.
 */
export function planarCentroid(g: AreaGeom): [number, number] {
  let A = 0;
  let X = 0;
  let Y = 0;
  for (const p of polygonsOf(g)) {
    const ring = p[0];
    let a = 0;
    let x = 0;
    let y = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const f = ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
      a += f;
      x += (ring[j][0] + ring[i][0]) * f;
      y += (ring[j][1] + ring[i][1]) * f;
    }
    A += a / 2;
    X += x;
    Y += y;
  }
  if (Math.abs(A) < 1e-14) {
    const [w, s, e, n] = geomBBox(g);
    return [(w + e) / 2, (s + n) / 2];
  }
  return [X / (6 * A), Y / (6 * A)];
}

// ---------------------------------------------------------------- scanline fill

/**
 * Even-odd scanline fill of one polygon (all its rings) into a w×h grid.
 * `rings` hold flattened grid coordinates [x0, y0, x1, y1, ...] (closed or not); a cell is inside when its
 * centre (col + 0.5, row + 0.5) is. Used for tile masks (Web Mercator pixels) and for area sampling.
 */
export function fillRings(
  out: Uint8Array | Int16Array | Int32Array,
  w: number,
  h: number,
  rings: readonly Float64Array[],
  value: number,
): void {
  // Collect the edges that can cross a row centre.
  let ne = 0;
  for (const r of rings) ne += r.length >> 1;
  const ex1 = new Float64Array(ne);
  const ey1 = new Float64Array(ne);
  const ex2 = new Float64Array(ne);
  const ey2 = new Float64Array(ne);
  let m = 0;
  for (const r of rings) {
    const n = r.length >> 1;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const y1 = r[2 * j + 1];
      const y2 = r[2 * i + 1];
      if (y1 === y2) continue;
      if ((y1 < 0 && y2 < 0) || (y1 > h && y2 > h)) continue;
      ex1[m] = r[2 * j];
      ey1[m] = y1;
      ex2[m] = r[2 * i];
      ey2[m] = y2;
      m++;
    }
  }
  if (!m) return;
  // Row range touched by the polygon.
  let ymin = Infinity;
  let ymax = -Infinity;
  for (let k = 0; k < m; k++) {
    if (ey1[k] < ymin) ymin = ey1[k];
    if (ey2[k] < ymin) ymin = ey2[k];
    if (ey1[k] > ymax) ymax = ey1[k];
    if (ey2[k] > ymax) ymax = ey2[k];
  }
  const r0 = Math.max(0, Math.floor(ymin - 0.5));
  const r1 = Math.min(h - 1, Math.ceil(ymax - 0.5));
  const xs = new Float64Array(m);
  for (let row = r0; row <= r1; row++) {
    const yc = row + 0.5;
    let n = 0;
    for (let k = 0; k < m; k++) {
      const a = ey1[k];
      const b = ey2[k];
      if (a <= yc !== b <= yc) xs[n++] = ex1[k] + ((yc - a) * (ex2[k] - ex1[k])) / (b - a);
    }
    if (n < 2) continue;
    const sorted = xs.subarray(0, n).sort();
    const base = row * w;
    for (let k = 0; k + 1 < n; k += 2) {
      const c0 = Math.max(0, Math.ceil(sorted[k] - 0.5));
      const c1 = Math.min(w - 1, Math.floor(sorted[k + 1] - 0.5));
      for (let c = c0; c <= c1; c++) out[base + c] = value;
    }
  }
}

// ---------------------------------------------------------------- noise

/** Ground scale used by every noise field: km per degree (≈ 40–42° N). */
const KM_PER_DEG_X = 84.0;
const KM_PER_DEG_Y = 111.0;

function hash2(seed: number, x: number, y: number): number {
  let h = (seed ^ Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

function valueNoise(seed: number, x: number, y: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash2(seed, xi, yi);
  const b = hash2(seed, xi + 1, yi);
  const c = hash2(seed, xi, yi + 1);
  const d = hash2(seed, xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

// Each octave is rotated, so the value-noise lattice does not show as horizontal/vertical streaks.
const OCT_COS = Array.from({ length: 8 }, (_, o) => Math.cos(0.61 + o * 1.13));
const OCT_SIN = Array.from({ length: 8 }, (_, o) => Math.sin(0.61 + o * 1.13));

/** Fractal value noise in [0, 1] (mean ≈ 0.5). */
export function fbm(seed: number, x: number, y: number, octaves: number): number {
  let sum = 0;
  let norm = 0;
  let amp = 1;
  let f = 1;
  for (let o = 0; o < octaves; o++) {
    const xr = (x * OCT_COS[o] - y * OCT_SIN[o]) * f + o * 17.3;
    const yr = (x * OCT_SIN[o] + y * OCT_COS[o]) * f - o * 9.1;
    sum += amp * valueNoise(seed + o * 1013, xr, yr);
    norm += amp;
    amp *= 0.5;
    f *= 2.03;
  }
  return sum / norm;
}

// ---------------------------------------------------------------- raster model (mock/data/raster.json)

/** Raises the forest score around a point, so every loss patch sits inside forest in 2018. */
export interface Bump {
  lon: number;
  lat: number;
  r_m: number;
  h: number;
}

/** Elliptic hole with no clear observations ("no data", hatched on the forest layers). */
export interface NoDataHole {
  lon: number;
  lat: number;
  rx_m: number;
  ry_m: number;
  rot_deg: number;
  years: number[];
}

/** Lowers the forest score towards lowland steppe and fields: full penalty past `to`, none before `from`. */
export interface Lowland {
  box: BBox;
  axis: 'lon' | 'lat';
  from: number;
  to: number;
  penalty: number;
}

export interface RasterModel {
  note: string;
  forest: { seed: number; scale_km: number; octaves: number; threshold: number };
  dndvi: { seed: number; scale_km: number; amplitude: number };
  lowlands: Lowland[];
  bumps: Bump[];
  nodata: NoDataHole[];
}

function lowlandPenalty(ls: readonly Lowland[], lon: number, lat: number): number {
  let p = 0;
  for (const l of ls) {
    if (lon < l.box[0] || lon > l.box[2] || lat < l.box[1] || lat > l.box[3]) continue;
    const v = l.axis === 'lat' ? lat : lon;
    const t = clamp((v - l.from) / (l.to - l.from), 0, 1);
    p += l.penalty * t * t * (3 - 2 * t);
  }
  return p;
}

/** Forest score without bumps: fractal noise minus the lowland penalty. */
export function baseForestScore(m: RasterModel, lon: number, lat: number): number {
  const k = 1 / m.forest.scale_km;
  return (
    fbm(m.forest.seed, (lon - 69) * KM_PER_DEG_X * k, (lat - 40) * KM_PER_DEG_Y * k, m.forest.octaves) -
    lowlandPenalty(m.lowlands, lon, lat)
  );
}

export function bumpAt(b: Bump, lon: number, lat: number): number {
  const dx = (lon - b.lon) * KM_PER_DEG_X * 1000;
  const dy = (lat - b.lat) * KM_PER_DEG_Y * 1000;
  const q = (dx * dx + dy * dy) / (b.r_m * b.r_m);
  if (q >= 1) return 0;
  const t = 1 - q;
  return b.h * t * t;
}

/** Bumps whose disc touches the bbox (pre-filter per tile). */
export function bumpsNear(bumps: readonly Bump[], bb: BBox): Bump[] {
  return bumps.filter((b) => {
    const rx = b.r_m / (KM_PER_DEG_X * 1000);
    const ry = b.r_m / (KM_PER_DEG_Y * 1000);
    return b.lon + rx >= bb[0] && b.lon - rx <= bb[2] && b.lat + ry >= bb[1] && b.lat - ry <= bb[3];
  });
}

export function forestScore(m: RasterModel, lon: number, lat: number, bumps: readonly Bump[] = m.bumps): number {
  let s = baseForestScore(m, lon, lat);
  for (const b of bumps) s += bumpAt(b, lon, lat);
  return s;
}

export function inHole(h: NoDataHole, lon: number, lat: number): boolean {
  const x = (lon - h.lon) * mPerDegLon(h.lat);
  const y = (lat - h.lat) * mPerDegLat(h.lat);
  const r = h.rot_deg * D2R;
  const u = x * Math.cos(r) + y * Math.sin(r);
  const v = -x * Math.sin(r) + y * Math.cos(r);
  return (u * u) / (h.rx_m * h.rx_m) + (v * v) / (h.ry_m * h.ry_m) <= 1;
}

export function holeBBox(h: NoDataHole): BBox {
  const r = Math.max(h.rx_m, h.ry_m);
  const dx = r / mPerDegLon(h.lat);
  const dy = r / mPerDegLat(h.lat);
  return [h.lon - dx, h.lat - dy, h.lon + dx, h.lat + dy];
}

/** Background ΔNDVI 2018→2025 outside the loss patches: faint, centred on 0. */
export function dndviBackground(m: RasterModel, lon: number, lat: number): number {
  const k = 1 / m.dndvi.scale_km;
  const n = fbm(m.dndvi.seed, (lon - 69) * KM_PER_DEG_X * k, (lat - 40) * KM_PER_DEG_Y * k, 4);
  return (n - 0.5) * 2 * m.dndvi.amplitude;
}

// ---------------------------------------------------------------- colours

export function hexToRgb(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const v = parseInt(m[1], 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}
