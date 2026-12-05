// Small geometry helpers. Relative imports only: web/mock/plugin.ts uses this under Node.
import type * as GeoJSON from 'geojson';

/** [west, south, east, north] */
export type BBox = [number, number, number, number];
export type AreaGeometry = GeoJSON.Polygon | GeoJSON.MultiPolygon;

export function geometryBBox(g: GeoJSON.Geometry): BBox {
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  const visit = (c: GeoJSON.Position) => {
    if (c[0] < w) w = c[0];
    if (c[0] > e) e = c[0];
    if (c[1] < s) s = c[1];
    if (c[1] > n) n = c[1];
  };
  const walk = (g2: GeoJSON.Geometry) => {
    switch (g2.type) {
      case 'Point':
        visit(g2.coordinates);
        break;
      case 'MultiPoint':
      case 'LineString':
        g2.coordinates.forEach(visit);
        break;
      case 'MultiLineString':
      case 'Polygon':
        g2.coordinates.forEach((r) => r.forEach(visit));
        break;
      case 'MultiPolygon':
        g2.coordinates.forEach((p) => p.forEach((r) => r.forEach(visit)));
        break;
      case 'GeometryCollection':
        g2.geometries.forEach(walk);
        break;
    }
  };
  walk(g);
  return [w, s, e, n];
}

export function bboxIntersects(a: BBox, b: BBox): boolean {
  return a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
}

export function bboxPolygon([w, s, e, n]: BBox): GeoJSON.Polygon {
  return {
    type: 'Polygon',
    coordinates: [
      [
        [w, s],
        [e, s],
        [e, n],
        [w, n],
        [w, s],
      ],
    ],
  };
}

function ringAreaCentroid(ring: GeoJSON.Position[]): { a: number; x: number; y: number } {
  let a = 0;
  let x = 0;
  let y = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const f = ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
    a += f;
    x += (ring[j][0] + ring[i][0]) * f;
    y += (ring[j][1] + ring[i][1]) * f;
  }
  return { a: a / 2, x, y };
}

/** Area-weighted centroid [lon, lat] of the outer rings (planar; fine for patch-sized shapes). */
export function polygonCentroid(g: AreaGeometry): [number, number] {
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
  let A = 0;
  let X = 0;
  let Y = 0;
  for (const p of polys) {
    const { a, x, y } = ringAreaCentroid(p[0]);
    A += a;
    X += x;
    Y += y;
  }
  if (Math.abs(A) < 1e-14) {
    const [w, s, e, n] = geometryBBox(g);
    return [(w + e) / 2, (s + n) / 2];
  }
  return [X / (6 * A), Y / (6 * A)];
}

/** Human name of an OSM boundary feature: prefers an explicit short name, then English, then local. */
export function featureName(f: GeoJSON.Feature): string | null {
  const p = (f.properties ?? {}) as Record<string, unknown>;
  for (const k of ['name', 'name_en', 'name:en', 'NAME', 'title']) {
    const v = p[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return null;
}
