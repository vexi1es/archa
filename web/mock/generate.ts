// DEV ONLY. Deterministic generator of the mock API data in web/mock/data (see mock/README.md).
// Run: `npm run mock:generate` (= `node mock/generate.ts`; Node strips the types natively).
// Flags: --refetch   download the OSM outlines again (otherwise data/aoi.geojson is reused, so runs are offline)
//        --aoi-only  stop after the outlines
// Everything except meta.build.built_at is a pure function of SEED and the outline files.
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type * as GeoJSON from 'geojson';
import type {
  Cause,
  ChecklistItem,
  Conf,
  LayerInfo,
  LegendItem,
  Level,
  Meta as ApiMeta,
  Metric,
  PatchDetail,
  PatchProps as ApiPatchProps,
  SeriesPoint,
  Stats as ApiStats,
  Validation,
} from '../src/api/types.ts';
import {
  Rng,
  baseForestScore,
  bboxUnion,
  clamp,
  distToBoundaryM,
  fillRings,
  forestScore,
  fromLocal,
  geomAreaM2,
  geomBBox,
  inHole,
  localFrame,
  mPerDegLat,
  mPerDegLon,
  planarCentroid,
  pointInGeom,
  polygonsOf,
  round,
  type AreaGeom,
  type BBox,
  type NoDataHole,
  type RasterModel,
  type Ring,
} from './shared.ts';

// The API allows null for these patch fields and for the stats summary; the generator always fills them.
type Filled<T, K extends keyof T> = Omit<T, K> & { [P in K]-?: NonNullable<T[P]> };
type PatchProps = Filled<
  ApiPatchProps,
  | 'district'
  | 'dist_road_m'
  | 'dist_water_m'
  | 'elev_m'
  | 'slope_deg'
  | 'northness'
  | 'ndvi_after'
  | 'd_nbr'
  | 'd_ndbi'
  | 'd_brightness'
>;
type PatchFeature = GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon, PatchProps>;
type ApiSummary = NonNullable<ApiStats['summary']>;
type Stats = Omit<ApiStats, 'summary' | 'units'> & { summary: { [P in keyof ApiSummary]: NonNullable<ApiSummary[P]> } };
type Meta = Omit<ApiMeta, 'districts' | 'protected_areas'> & {
  districts: GeoJSON.FeatureCollection<AreaGeom>;
  protected_areas: GeoJSON.FeatureCollection<AreaGeom>;
};

const HERE = dirname(fileURLToPath(import.meta.url));
const DATA = join(HERE, 'data');
const ARGS = new Set(process.argv.slice(2));

const SEED = 20261205;
const BASE_YEAR = 2018;
const YEARS = [2019, 2020, 2021, 2022, 2023, 2024, 2025];
const CAUSES: Cause[] = ['logging', 'fire', 'natural_degradation'];
const METHOD_VERSION = '0.1.0';
const FOREST_2018_TARGET_HA = 61_000;
/** Bostanlyk patches: Chimgan – Beldersay – Charvak. */
const BOS_BOX: BBox = [69.85, 41.45, 70.15, 41.7];
/** Zaamin patches: the juniper belt of the Turkestan range. */
const ZAA_BOX: BBox = [68.2, 39.54, 68.66, 39.78];
const ANALYSED: Record<string, number> = {
  Bostanlyk: 0.94,
  Zaamin: 0.91,
  'Ugam-Chatkal National Park': 0.95,
  'Zaamin National Park': 0.9,
};

// ================================================================ JSON output

/** Pretty JSON with compact geometry: coordinates and small flat objects stay on one line. */
function formatJson(value: unknown): string {
  const flat = (v: unknown): boolean => v === null || typeof v !== 'object';
  const fmt = (v: unknown, ind: string, key?: string): string => {
    if (key === 'coordinates' || key === 'bbox' || key === 'bounds' || key === 'box') return JSON.stringify(v);
    if (Array.isArray(v)) {
      if (!v.length) return '[]';
      if (v.every(flat)) return JSON.stringify(v);
      const inner = ind + '  ';
      return `[\n${v.map((x) => inner + fmt(x, inner)).join(',\n')}\n${ind}]`;
    }
    if (v && typeof v === 'object') {
      const entries = Object.entries(v).filter(([, x]) => x !== undefined);
      if (!entries.length) return '{}';
      if (entries.every(([, x]) => flat(x))) {
        const one = `{ ${entries.map(([k, x]) => `${JSON.stringify(k)}: ${JSON.stringify(x)}`).join(', ')} }`;
        if (one.length <= 110) return one;
      }
      const inner = ind + '  ';
      return `{\n${entries.map(([k, x]) => `${inner}${JSON.stringify(k)}: ${fmt(x, inner, k)}`).join(',\n')}\n${ind}}`;
    }
    return JSON.stringify(v);
  };
  return fmt(value, '') + '\n';
}

async function writeJson(rel: string, value: unknown): Promise<number> {
  const text = formatJson(value);
  await writeFile(join(DATA, rel), text, 'utf8');
  return Buffer.byteLength(text);
}

// ================================================================ AOI from OpenStreetMap (Nominatim)

type UnitKind = 'district' | 'protected_area';

interface UnitProps {
  name: string;
  kind: UnitKind;
  name_osm: string;
  name_local: string;
  osm_id: string | null;
  source: string;
  approx?: true;
}

interface UnitSpec {
  name: string;
  kind: UnitKind | 'water';
  osm_id: string;
  queries: string[];
  /** expected region: a result must overlap it */
  expect: BBox;
  /** hand-made outline used when every request fails */
  approx: Ring;
}

const OSM_SOURCE = 'OpenStreetMap contributors (ODbL)';
// Generic client name, as the Nominatim usage policy asks for; no personal or project data.
const USER_AGENT = 'aoi-dev-mock/0.1';
const NOMINATIM = 'https://nominatim.openstreetmap.org';
const POLY = 'format=geojson&polygon_geojson=1&polygon_threshold=0.001&namedetails=1&accept-language=en';

const UNITS: UnitSpec[] = [
  {
    name: 'Bostanlyk',
    kind: 'district',
    osm_id: 'R2120216',
    queries: ['Bostanliq District, Tashkent Region', 'Bostanliq District'],
    expect: [69.3, 41.2, 71.4, 42.4],
    approx: [
      [69.62, 41.5], [69.8, 41.42], [70.05, 41.4], [70.25, 41.45], [70.55, 41.62], [70.95, 41.75],
      [71.2, 42.1], [70.8, 42.3], [70.3, 42.1], [69.95, 41.85], [69.7, 41.72], [69.62, 41.5],
    ],
  },
  {
    name: 'Zaamin',
    kind: 'district',
    osm_id: 'R7587152',
    queries: ['Zaamin District, Jizzakh Region', 'Zomin District'],
    expect: [67.8, 39.3, 69.2, 40.6],
    approx: [
      [68.05, 39.55], [68.55, 39.5], [68.85, 39.6], [68.95, 39.95], [68.75, 40.25], [68.35, 40.35],
      [68.05, 40.1], [68.05, 39.55],
    ],
  },
  {
    name: 'Ugam-Chatkal National Park',
    kind: 'protected_area',
    osm_id: 'R2973056',
    queries: ['Ugam-Chatkal National Park'],
    expect: [69.3, 41.1, 71.5, 42.6],
    approx: [
      [69.75, 41.45], [70.2, 41.42], [70.6, 41.65], [71.05, 41.9], [70.95, 42.25], [70.4, 42.2],
      [69.95, 41.9], [69.8, 41.7], [69.75, 41.45],
    ],
  },
  {
    name: 'Zaamin National Park',
    kind: 'protected_area',
    osm_id: 'R8792200',
    queries: ['Zaamin National Park'],
    expect: [67.9, 39.3, 69.1, 40.1],
    approx: [[68.25, 39.55], [68.65, 39.55], [68.7, 39.72], [68.4, 39.78], [68.25, 39.7], [68.25, 39.55]],
  },
];

// Charvak reservoir: keeps mock patches and mock forest off the water. Not part of the API.
const WATER: UnitSpec = {
  name: 'Charvak Reservoir',
  kind: 'water',
  osm_id: 'R2979229',
  queries: ['Charvak Reservoir', 'Charvak'],
  expect: [69.8, 41.5, 70.25, 41.8],
  approx: [],
};

let lastRequest = 0;
async function nominatim(path: string): Promise<GeoJSON.FeatureCollection | null> {
  const wait = lastRequest + 1100 - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastRequest = Date.now();
  const url = `${NOMINATIM}${path}`;
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/geo+json, application/json' },
      signal: AbortSignal.timeout(30_000),
    });
    lastRequest = Date.now();
    if (!res.ok) {
      console.warn(`  ${res.status} ${res.statusText} for ${url}`);
      return null;
    }
    const json = (await res.json()) as GeoJSON.FeatureCollection;
    return Array.isArray(json.features) ? json : null;
  } catch (e) {
    lastRequest = Date.now();
    console.warn(`  request failed for ${url}: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
}

function isArea(g: GeoJSON.Geometry | null): g is AreaGeom {
  return !!g && (g.type === 'Polygon' || g.type === 'MultiPolygon');
}

function osmRef(p: Record<string, unknown>): string | null {
  const t = typeof p.osm_type === 'string' ? p.osm_type : '';
  const id = p.osm_id;
  if (!t || (typeof id !== 'number' && typeof id !== 'string')) return null;
  return `${t[0].toUpperCase()}${id}`;
}

function pickResult(fc: GeoJSON.FeatureCollection | null, spec: UnitSpec): GeoJSON.Feature<AreaGeom> | null {
  if (!fc) return null;
  const ok = fc.features.filter((f): f is GeoJSON.Feature<AreaGeom> => {
    if (!isArea(f.geometry)) return false;
    // "Charvak" also matches the town of that name: for water accept water bodies only
    const cat = (f.properties ?? {}).category;
    if (spec.kind === 'water' && cat !== 'water' && cat !== 'natural') return false;
    const b = geomBBox(f.geometry);
    return b[0] <= spec.expect[2] && b[2] >= spec.expect[0] && b[1] <= spec.expect[3] && b[3] >= spec.expect[1];
  });
  return ok.find((f) => osmRef(f.properties ?? {}) === spec.osm_id) ?? ok[0] ?? null;
}

async function fetchUnit(spec: UnitSpec): Promise<GeoJSON.Feature<AreaGeom> | null> {
  for (const q of spec.queries) {
    const hit = pickResult(await nominatim(`/search?${POLY}&limit=5&q=${encodeURIComponent(q)}`), spec);
    if (hit) {
      console.log(`  ${spec.name}: "${q}" -> ${osmRef(hit.properties ?? {})} ${hit.geometry.type}`);
      return hit;
    }
  }
  if (spec.osm_id) {
    const hit = pickResult(await nominatim(`/lookup?${POLY}&osm_ids=${spec.osm_id}`), spec);
    if (hit) {
      console.log(`  ${spec.name}: lookup ${spec.osm_id} -> ${hit.geometry.type}`);
      return hit;
    }
  }
  return null;
}

// ---------------------------------------------------------------- simplification

function sqSegDist(p: GeoJSON.Position, a: GeoJSON.Position, b: GeoJSON.Position): number {
  let x = a[0];
  let y = a[1];
  let dx = b[0] - x;
  let dy = b[1] - y;
  if (dx !== 0 || dy !== 0) {
    const t = ((p[0] - x) * dx + (p[1] - y) * dy) / (dx * dx + dy * dy);
    if (t > 1) {
      x = b[0];
      y = b[1];
    } else if (t > 0) {
      x += dx * t;
      y += dy * t;
    }
  }
  dx = p[0] - x;
  dy = p[1] - y;
  return dx * dx + dy * dy;
}

/** Douglas–Peucker on an open polyline; keeps both ends. */
function douglasPeucker(pts: Ring, tol: number): Ring {
  if (pts.length <= 2) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  const t2 = tol * tol;
  while (stack.length) {
    const [a, b] = stack.pop() as [number, number];
    let best = -1;
    let idx = -1;
    for (let i = a + 1; i < b; i++) {
      const d = sqSegDist(pts[i], pts[a], pts[b]);
      if (d > best) {
        best = d;
        idx = i;
      }
    }
    if (idx > 0 && best > t2) {
      keep[idx] = 1;
      stack.push([a, idx], [idx, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

/** Rounds to 5 decimals (~1 m), drops repeated points and, with tol > 0, simplifies. Null when degenerate. */
function cleanRing(ring: Ring, tol: number): Ring | null {
  let pts: Ring = [];
  for (const c of ring) {
    const p = [round(c[0], 5), round(c[1], 5)];
    const last = pts[pts.length - 1];
    if (!last || last[0] !== p[0] || last[1] !== p[1]) pts.push(p);
  }
  if (pts.length > 1 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop();
  if (tol > 0 && pts.length > 8) {
    // split the closed ring at its farthest point from the first vertex, simplify both halves
    let far = 0;
    let best = -1;
    for (let i = 1; i < pts.length; i++) {
      const d = (pts[i][0] - pts[0][0]) ** 2 + (pts[i][1] - pts[0][1]) ** 2;
      if (d > best) {
        best = d;
        far = i;
      }
    }
    const a = douglasPeucker(pts.slice(0, far + 1), tol);
    const b = douglasPeucker([...pts.slice(far), pts[0]], tol);
    pts = [...a.slice(0, -1), ...b.slice(0, -1)];
  }
  if (pts.length < 3) return null;
  return [...pts, pts[0]];
}

function cleanGeom(g: AreaGeom, tol: number): AreaGeom | null {
  const polys: Ring[][] = [];
  for (const p of polygonsOf(g)) {
    const outer = cleanRing(p[0], tol);
    if (!outer) continue;
    const holes = p.slice(1).map((r) => cleanRing(r, tol)).filter((r): r is Ring => !!r);
    polys.push([outer, ...holes]);
  }
  if (!polys.length) return null;
  return polys.length === 1 ? { type: 'Polygon', coordinates: polys[0] } : { type: 'MultiPolygon', coordinates: polys };
}

function unitFeature(spec: UnitSpec, raw: GeoJSON.Feature<AreaGeom> | null, tol: number): GeoJSON.Feature<AreaGeom> | null {
  const geom = raw
    ? cleanGeom(raw.geometry, tol)
    : spec.approx.length
      ? cleanGeom({ type: 'Polygon', coordinates: [spec.approx] }, 0)
      : null;
  if (!geom) return null;
  const p = (raw?.properties ?? {}) as Record<string, unknown>;
  const names = (p.namedetails ?? {}) as Record<string, unknown>;
  const local = typeof names.name === 'string' ? names.name : typeof p.name === 'string' ? p.name : spec.name;
  const props: Record<string, unknown> = {
    name: spec.name,
    kind: spec.kind,
    name_osm: local,
    name_local: local,
    osm_id: raw ? osmRef(p) : null,
    source: OSM_SOURCE,
  };
  if (!raw) props.approx = true;
  return { type: 'Feature', properties: props, geometry: geom };
}

type AreaFC = GeoJSON.FeatureCollection<AreaGeom>;

async function ensureOutlines(): Promise<{ aoi: AreaFC; water: AreaFC }> {
  const aoiPath = join(DATA, 'aoi.geojson');
  const waterPath = join(DATA, 'water.geojson');
  const refetch = ARGS.has('--refetch');
  let aoi: AreaFC | null = null;
  let water: AreaFC | null = null;
  if (!refetch && existsSync(aoiPath)) aoi = JSON.parse(await readFile(aoiPath, 'utf8')) as AreaFC;
  if (!refetch && existsSync(waterPath)) water = JSON.parse(await readFile(waterPath, 'utf8')) as AreaFC;
  if (aoi && water) return { aoi, water };

  console.log('Fetching outlines from Nominatim (>= 1.1 s between requests)...');
  if (!aoi) {
    const raws: (GeoJSON.Feature<AreaGeom> | null)[] = [];
    for (const u of UNITS) {
      const r = await fetchUnit(u);
      if (!r) console.warn(`  ${u.name}: every request failed, using a hand-made approximate outline (approx: true)`);
      raws.push(r);
    }
    // Keep the file small (< 300 KB): simplify harder until it fits.
    for (const tol of [0, 0.0003, 0.0006, 0.001, 0.002, 0.004]) {
      const feats = UNITS.map((u, i) => unitFeature(u, raws[i], tol)).filter((f): f is GeoJSON.Feature<AreaGeom> => !!f);
      aoi = { type: 'FeatureCollection', features: feats };
      const size = Buffer.byteLength(formatJson(aoi));
      if (size < 300_000) {
        console.log(`  aoi.geojson: ${(size / 1024).toFixed(0)} KB (extra simplification ${tol}°)`);
        break;
      }
    }
    await writeJson('aoi.geojson', aoi);
  }
  if (!water) {
    const r = await fetchUnit(WATER);
    const f = r ? unitFeature(WATER, r, 0.0003) : null;
    if (!f) console.warn('  Charvak Reservoir: not available, mock patches and forest may touch the water');
    water = { type: 'FeatureCollection', features: f ? [f] : [] };
    await writeJson('water.geojson', water);
  }
  return { aoi: aoi as AreaFC, water };
}

// ================================================================ the patch plan

type Shape = 'blob' | 'strip' | 'multi' | 'tiny' | 'example';
interface Plan {
  year: number;
  cause: Cause;
  shape: Shape;
  /** target area, ha (the stored area is measured on the final geometry) */
  ha: number;
  region: 'BOS' | 'ZAA';
  /** Zaamin only: inside Zaamin National Park? (the Chimgan–Charvak box lies in Ugam-Chatkal NP) */
  inPark?: boolean;
  /** priority level the terrain values are drawn to reach */
  level: Level;
  /** one deliberately failed check: lowers cause_conf one step */
  fail?: 'ndvi' | 'brightness';
  construction?: true;
  /** flagged "possible_grass_drought"; recovers next summer, so persistence is unconfirmed */
  drought?: true;
}

// 28 patches: 4 per loss year; 14 logging (3 construction), 7 fire, 7 natural degradation;
// 22 in Bostanlyk, 6 in Zaamin; 2 MultiPolygons, 2 below 0.1 ha, 5 strips. 9 High, 12 Medium, 7 Low.
const PLAN: Plan[] = [
  { year: 2019, cause: 'logging', shape: 'blob', ha: 0.82, region: 'BOS', level: 'Low', fail: 'brightness' },
  { year: 2019, cause: 'fire', shape: 'blob', ha: 2.6, region: 'BOS', level: 'High' },
  { year: 2019, cause: 'natural_degradation', shape: 'blob', ha: 1.4, region: 'ZAA', inPark: true, level: 'Medium' },
  { year: 2019, cause: 'logging', shape: 'strip', ha: 0.45, region: 'BOS', level: 'Low', fail: 'brightness' },

  { year: 2020, cause: 'logging', shape: 'strip', ha: 0.62, region: 'BOS', level: 'Medium' },
  { year: 2020, cause: 'fire', shape: 'multi', ha: 1.9, region: 'BOS', level: 'High' },
  { year: 2020, cause: 'natural_degradation', shape: 'blob', ha: 0.35, region: 'BOS', level: 'Low', fail: 'brightness' },
  { year: 2020, cause: 'logging', shape: 'blob', ha: 3.2, region: 'ZAA', inPark: false, level: 'Low' },

  { year: 2021, cause: 'logging', shape: 'blob', ha: 0.9, region: 'BOS', level: 'Medium', fail: 'brightness', construction: true },
  { year: 2021, cause: 'fire', shape: 'blob', ha: 4.1, region: 'BOS', level: 'High' },
  { year: 2021, cause: 'natural_degradation', shape: 'blob', ha: 0.6, region: 'BOS', level: 'Low', drought: true },
  { year: 2021, cause: 'logging', shape: 'tiny', ha: 0.07, region: 'BOS', level: 'Low', fail: 'brightness' },

  { year: 2022, cause: 'logging', shape: 'strip', ha: 0.5, region: 'BOS', level: 'Medium' },
  { year: 2022, cause: 'fire', shape: 'blob', ha: 1.1, region: 'ZAA', inPark: true, level: 'High' },
  { year: 2022, cause: 'natural_degradation', shape: 'blob', ha: 2.2, region: 'BOS', level: 'Medium' },
  { year: 2022, cause: 'logging', shape: 'blob', ha: 1.6, region: 'BOS', level: 'High' },

  { year: 2023, cause: 'logging', shape: 'example', ha: 1.24, region: 'BOS', level: 'High', construction: true },
  { year: 2023, cause: 'fire', shape: 'blob', ha: 0.9, region: 'BOS', level: 'Medium' },
  { year: 2023, cause: 'natural_degradation', shape: 'blob', ha: 0.28, region: 'ZAA', inPark: false, level: 'Low', drought: true },
  { year: 2023, cause: 'logging', shape: 'strip', ha: 0.7, region: 'BOS', level: 'High' },

  { year: 2024, cause: 'logging', shape: 'multi', ha: 1.3, region: 'BOS', level: 'High' },
  { year: 2024, cause: 'fire', shape: 'blob', ha: 2.9, region: 'ZAA', inPark: false, level: 'Medium' },
  { year: 2024, cause: 'natural_degradation', shape: 'tiny', ha: 0.085, region: 'BOS', level: 'Medium' },
  { year: 2024, cause: 'logging', shape: 'blob', ha: 0.55, region: 'BOS', level: 'Medium', construction: true },

  { year: 2025, cause: 'logging', shape: 'blob', ha: 4.6, region: 'BOS', level: 'High' },
  { year: 2025, cause: 'fire', shape: 'blob', ha: 0.75, region: 'BOS', level: 'Medium' },
  { year: 2025, cause: 'natural_degradation', shape: 'blob', ha: 1.8, region: 'ZAA', inPark: true, level: 'Medium' },
  { year: 2025, cause: 'logging', shape: 'strip', ha: 0.38, region: 'BOS', level: 'Medium' },
];

/** FRONTEND_BRIEF §6, verbatim. Only the rectangle is resized (same SW corner) so that its area really is 1.24 ha. */
const EXAMPLE: PatchProps = {
  id: 'MOCK-2023-0007',
  year: 2023,
  area: 1.24,
  presumed_cause: 'logging',
  district: 'Bostanlyk',
  protected_area: 'Ugam-Chatkal National Park',
  dist_road_m: 140.0,
  dist_water_m: 320.0,
  elev_m: 1640,
  slope_deg: 27.5,
  northness: 0.71,
  priority_score: 7,
  priority_level: 'High',
  priority_reasons: 'protected area +2; slope ≥ 25° +1; near water +1; year ≥ 2023 +1; area ≥ 1 ha +1; high confidence +1',
  year_window: '2022-07..2023-08',
  year_conf: 0.82,
  persistence: 'confirmed',
  month_window: null,
  cause_detail: 'construction',
  cause_conf: 'high',
  ndvi_before: 0.58,
  ndvi_after: 0.21,
  d_ndvi: -0.37,
  d_nbr: -0.31,
  d_ndbi: 0.14,
  d_brightness: 0.06,
  firms_count: 0,
  firms_nearest_date: null,
  hansen_overlap: 0.4,
  hansen_year: 2023,
  n_obs_min: 5,
  method_version: '0.1.0',
};
const EXAMPLE_SW: [number, number] = [70.0312, 41.5521];
const EXAMPLE_SIZE_DEG: [number, number] = [0.0019, 0.0012];

// ================================================================ priority rule

const PRIORITY_RULE =
  'Priority: protected area +2, slope ≥ 25° +1, near water +1, 2023 or later +1, area ≥ 1 ha +1, high confidence +1';

type PriorityInput = Pick<PatchProps, 'protected_area' | 'slope_deg' | 'dist_water_m' | 'year' | 'area' | 'cause_conf'>;
const PRIORITY_TERMS: { label: string; pts: number; test: (p: PriorityInput) => boolean }[] = [
  { label: 'protected area +2', pts: 2, test: (p) => p.protected_area !== null },
  { label: 'slope ≥ 25° +1', pts: 1, test: (p) => p.slope_deg >= 25 },
  { label: 'near water +1', pts: 1, test: (p) => p.dist_water_m < 500 },
  { label: 'year ≥ 2023 +1', pts: 1, test: (p) => p.year >= 2023 },
  { label: 'area ≥ 1 ha +1', pts: 1, test: (p) => p.area >= 1 },
  { label: 'high confidence +1', pts: 1, test: (p) => p.cause_conf === 'high' },
];

function levelOf(score: number): Level {
  return score >= 5 ? 'High' : score >= 3 ? 'Medium' : 'Low';
}

function priority(p: PriorityInput): { score: number; level: Level; reasons: string } {
  const hit = PRIORITY_TERMS.filter((t) => t.test(p));
  const score = hit.reduce((s, t) => s + t.pts, 0);
  return { score, level: levelOf(score), reasons: hit.map((t) => t.label).join('; ') || 'no priority factors' };
}

// ================================================================ checklist and confidence

const MINUS = '−';
const signed2 = (x: number): string => (x < 0 ? MINUS : '') + Math.abs(x).toFixed(2);

type ChecklistInput = Pick<
  PatchProps,
  'presumed_cause' | 'cause_detail' | 'd_ndvi' | 'd_nbr' | 'd_ndbi' | 'd_brightness' | 'firms_count' | 'persistence' | 'year'
>;

function checklist(p: ChecklistInput): ChecklistItem[] {
  const persists: ChecklistItem = {
    rule: 'Persists next summer',
    passed: p.persistence === 'confirmed',
    value: p.persistence === 'confirmed' ? 'yes' : p.year >= 2025 ? 'no 2026 data' : 'no',
  };
  switch (p.presumed_cause) {
    case 'fire':
      return [
        { rule: 'dNBR ≥ 0.27', passed: -p.d_nbr >= 0.27, value: (-p.d_nbr).toFixed(2) },
        { rule: 'FIRMS hotspot within 1 km', passed: p.firms_count >= 1, value: String(p.firms_count) },
        { rule: 'ΔNDVI ≤ −0.15', passed: p.d_ndvi <= -0.15, value: signed2(p.d_ndvi) },
        persists,
      ];
    case 'logging': {
      const items: ChecklistItem[] = [
        { rule: 'ΔNDVI ≤ −0.15', passed: p.d_ndvi <= -0.15, value: signed2(p.d_ndvi) },
        { rule: 'ΔBrightness ≥ 0.03', passed: p.d_brightness >= 0.03, value: signed2(p.d_brightness) },
        { rule: 'No FIRMS hotspot within 1 km', passed: p.firms_count === 0, value: String(p.firms_count) },
        persists,
      ];
      if (p.cause_detail === 'construction')
        items.push({ rule: 'ΔNDBI ≥ 0.10', passed: p.d_ndbi >= 0.1, value: signed2(p.d_ndbi) });
      return items;
    }
    case 'natural_degradation':
      return [
        { rule: 'ΔNDVI ≤ −0.08', passed: p.d_ndvi <= -0.08, value: signed2(p.d_ndvi) },
        { rule: 'ΔBrightness < 0.03', passed: p.d_brightness < 0.03, value: signed2(p.d_brightness) },
        { rule: 'No FIRMS hotspot within 1 km', passed: p.firms_count === 0, value: String(p.firms_count) },
        persists,
      ];
  }
}

/** Every failed check lowers the confidence one step; natural degradation is never "high". */
function confidence(cause: Cause, items: readonly ChecklistItem[]): Conf {
  const fails = items.filter((i) => !i.passed).length;
  if (cause === 'natural_degradation') return fails === 0 ? 'medium' : 'low';
  return fails === 0 ? 'high' : fails === 1 ? 'medium' : 'low';
}

// ================================================================ geometry

type XY = [number, number];

function polyArea(pts: readonly XY[]): number {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
  return a / 2;
}
const scaled = (pts: readonly XY[], k: number): XY[] => pts.map(([x, y]) => [x * k, y * k]);
const moved = (pts: readonly XY[], dx: number, dy: number): XY[] => pts.map(([x, y]) => [x + dx, y + dy]);
function rotated(pts: readonly XY[], a: number): XY[] {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return pts.map(([x, y]) => [x * c - y * s, x * s + y * c]);
}
const fitArea = (pts: readonly XY[], m2: number): XY[] => scaled(pts, Math.sqrt(m2 / Math.abs(polyArea(pts))));
const maxRadius = (pts: readonly XY[]): number => Math.max(...pts.map(([x, y]) => Math.hypot(x, y)));

/** Irregular blob: n jittered vertices around a centre (star-shaped, so never self-intersecting). */
function blobShape(rng: Rng, m2: number, nMin: number, nMax: number, maxElong: number): XY[] {
  const n = rng.int(nMin, nMax);
  const harm = [1, 2, 3].map((k) => ({ a: rng.range(0, 0.22 / k), p: rng.range(0, 2 * Math.PI) }));
  const pts: XY[] = [];
  for (let i = 0; i < n; i++) {
    const th = ((i + rng.range(-0.3, 0.3)) / n) * 2 * Math.PI;
    let r = 1 + rng.range(-0.12, 0.12);
    harm.forEach((h, k) => (r += h.a * Math.cos((k + 1) * th + h.p)));
    pts.push([r * Math.cos(th), r * Math.sin(th)]);
  }
  const e = rng.range(1, maxElong);
  return fitArea(rotated(pts.map(([x, y]): XY => [x * e, y / e]), rng.range(0, Math.PI)), m2);
}

/** Road- or firebreak-like strip, aspect 4.5–7.5 : 1, gently bent. */
function stripShape(rng: Rng, m2: number): XY[] {
  const aspect = rng.range(4.5, 7.5);
  const w = Math.sqrt(m2 / aspect);
  const len = aspect * w;
  const m = rng.int(4, 6);
  const bend = rng.range(-0.07, 0.07) * len;
  const top: XY[] = [];
  const bottom: XY[] = [];
  for (let k = 0; k <= m; k++) {
    const t = k / m;
    const x = (t - 0.5) * len;
    const y = bend * Math.sin(Math.PI * t);
    const hw = (w / 2) * (1 + rng.range(-0.1, 0.1));
    bottom.push([x, y - hw]);
    top.push([x, y + hw]);
  }
  return fitArea(rotated([...bottom, ...top.reverse()], rng.range(0, Math.PI)), m2);
}

/** 2–3 separate blobs (one patch seen as several pieces). */
function multiShape(rng: Rng, m2: number): XY[][] {
  const shares = rng.chance(0.5) ? [0.58, 0.42] : [0.46, 0.33, 0.21];
  const parts: XY[][] = [];
  const discs: { x: number; y: number; r: number }[] = [];
  for (const share of shares) {
    const shape = blobShape(rng, m2 * share, 8, 12, 1.35);
    const r = maxRadius(shape);
    let x = 0;
    let y = 0;
    if (discs.length) {
      for (let tries = 0; tries < 500; tries++) {
        const base = discs[rng.int(0, discs.length - 1)];
        const ang = rng.range(0, 2 * Math.PI);
        const d = base.r + r + rng.range(18, 60);
        x = base.x + d * Math.cos(ang);
        y = base.y + d * Math.sin(ang);
        if (discs.every((c) => Math.hypot(c.x - x, c.y - y) > c.r + r + 12)) break;
      }
    }
    discs.push({ x, y, r });
    parts.push(moved(shape, x, y));
  }
  const cx = discs.reduce((s, c) => s + c.x, 0) / discs.length;
  const cy = discs.reduce((s, c) => s + c.y, 0) / discs.length;
  return parts.map((p) => moved(p, -cx, -cy));
}

/** Local metres -> closed, counter-clockwise lon/lat ring with 6 decimals (~0.1 m). */
function toRing(lon0: number, lat0: number, pts: readonly XY[]): Ring {
  const f = localFrame(lon0, lat0);
  const ring: Ring = pts.map(([x, y]) => {
    const [lon, lat] = fromLocal(f, x, y);
    return [round(lon, 6), round(lat, 6)];
  });
  if (polyArea(pts) < 0) ring.reverse();
  ring.push([ring[0][0], ring[0][1]]);
  return ring;
}

function buildShape(rng: Rng, plan: Plan, lon: number, lat: number): AreaGeom {
  const m2 = plan.ha * 10_000;
  switch (plan.shape) {
    case 'blob':
      return { type: 'Polygon', coordinates: [toRing(lon, lat, blobShape(rng, m2, 8, 16, 1.8))] };
    case 'tiny':
      return { type: 'Polygon', coordinates: [toRing(lon, lat, blobShape(rng, m2, 8, 10, 1.3))] };
    case 'strip':
      return { type: 'Polygon', coordinates: [toRing(lon, lat, stripShape(rng, m2))] };
    case 'multi':
      return { type: 'MultiPolygon', coordinates: multiShape(rng, m2).map((p) => [toRing(lon, lat, p)]) };
    case 'example':
      return exampleGeom();
  }
}

/** The brief's rectangle, resized around its SW corner to 1.24 ha (the brief's 0.0019° × 0.0012° box is 2.11 ha). */
function exampleGeom(): GeoJSON.Polygon {
  const [w, s] = EXAMPLE_SW;
  const rect = (dx: number, dy: number): GeoJSON.Polygon => {
    const e = round(w + dx, 7);
    const n = round(s + dy, 7);
    return { type: 'Polygon', coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] };
  };
  let k = Math.sqrt((EXAMPLE.area * 10_000) / geomAreaM2(rect(EXAMPLE_SIZE_DEG[0], EXAMPLE_SIZE_DEG[1])));
  for (let i = 0; i < 3; i++) {
    const g = rect(EXAMPLE_SIZE_DEG[0] * k, EXAMPLE_SIZE_DEG[1] * k);
    k *= Math.sqrt((EXAMPLE.area * 10_000) / geomAreaM2(g));
  }
  return rect(EXAMPLE_SIZE_DEG[0] * k, EXAMPLE_SIZE_DEG[1] * k);
}

function vertices(g: AreaGeom): GeoJSON.Position[] {
  return polygonsOf(g).flatMap((p) => p.flatMap((r) => r));
}

// ================================================================ placement

interface Unit {
  name: string;
  kind: UnitKind;
  geom: AreaGeom;
  feature: GeoJSON.Feature<AreaGeom>;
}

interface World {
  districts: Unit[];
  parks: Unit[];
  water: AreaGeom[];
  model: RasterModel;
  placed: { lon: number; lat: number }[];
}

function unitByName(units: Unit[], name: string): Unit {
  const u = units.find((x) => x.name === name);
  if (!u) throw new Error(`outline "${name}" missing from aoi.geojson`);
  return u;
}

function parkAt(world: World, lon: number, lat: number): string | null {
  return world.parks.find((p) => pointInGeom(lon, lat, p.geom))?.name ?? null;
}

function distM(a: { lon: number; lat: number }, lon: number, lat: number): number {
  return Math.hypot((a.lon - lon) * mPerDegLon(lat), (a.lat - lat) * mPerDegLat(lat));
}

/** All vertices in the district, none in the water, and every vertex on the same side of each park boundary. */
function geomFits(g: AreaGeom, district: AreaGeom, world: World): boolean {
  const [clon, clat] = planarCentroid(g);
  const park = parkAt(world, clon, clat);
  return vertices(g).every(
    ([lon, lat]) =>
      pointInGeom(lon, lat, district) &&
      !world.water.some((w) => pointInGeom(lon, lat, w)) &&
      parkAt(world, lon, lat) === park,
  );
}

function placePatch(rng: Rng, plan: Plan, world: World): AreaGeom {
  const district = unitByName(world.districts, plan.region === 'BOS' ? 'Bostanlyk' : 'Zaamin').geom;
  const box = plan.region === 'BOS' ? BOS_BOX : ZAA_BOX;
  const minGap = plan.region === 'BOS' ? 1300 : 1800;
  const znp = unitByName(world.parks, 'Zaamin National Park').geom;
  for (let attempt = 0; attempt < 40; attempt++) {
    // Draw candidates, keep the 8 first valid ones, try the most "forested" first.
    const cands: { lon: number; lat: number; s: number }[] = [];
    for (let i = 0; i < 6000 && cands.length < 8; i++) {
      const lon = rng.range(box[0], box[2]);
      const lat = rng.range(box[1], box[3]);
      if (!pointInGeom(lon, lat, district) || distToBoundaryM(lon, lat, district) < 500) continue;
      if (world.water.some((w) => pointInGeom(lon, lat, w) || distToBoundaryM(lon, lat, w) < 600)) continue;
      if (world.placed.some((p) => distM(p, lon, lat) < minGap)) continue;
      if (plan.region === 'ZAA' && pointInGeom(lon, lat, znp) !== !!plan.inPark) continue;
      if (world.parks.some((p) => distToBoundaryM(lon, lat, p.geom) < 400)) continue;
      cands.push({ lon, lat, s: baseForestScore(world.model, lon, lat) });
    }
    cands.sort((a, b) => b.s - a.s);
    for (const c of cands) {
      const g = buildShape(rng, plan, c.lon, c.lat);
      if (geomFits(g, district, world)) return g;
    }
  }
  throw new Error(`could not place the ${plan.year} ${plan.cause} patch in ${plan.region}`);
}

// ================================================================ patch properties

interface Spectral {
  ndvi_before: number;
  ndvi_after: number;
  d_ndvi: number;
  d_nbr: number;
  d_ndbi: number;
  d_brightness: number;
  firms_count: number;
  firms_nearest_date: string | null;
}

function fireDate(rng: Rng, year: number): string {
  // between the two summer composites: mostly late summer–autumn of year-1, otherwise spring–early summer
  const autumn = rng.chance(0.6);
  const a = autumn ? Date.UTC(year - 1, 7, 22) : Date.UTC(year, 2, 25);
  const b = autumn ? Date.UTC(year - 1, 9, 31) : Date.UTC(year, 6, 15);
  return new Date(a + rng.next() * (b - a)).toISOString().slice(0, 10);
}

function spectral(rng: Rng, plan: Plan): Spectral {
  const r2 = (x: number) => round(x, 2);
  let before = r2(rng.range(0.53, 0.72));
  let dNdvi = 0;
  let dNbr = 0;
  let dNdbi = 0;
  let dBright = 0;
  let firms = 0;
  let firmsDate: string | null = null;
  switch (plan.cause) {
    case 'fire':
      dNdvi = plan.fail === 'ndvi' ? rng.range(-0.144, -0.09) : rng.range(-0.42, -0.17);
      dNbr = rng.range(-0.56, -0.28);
      dNdbi = rng.range(0.02, 0.09);
      dBright = rng.range(-0.06, -0.012);
      firms = rng.int(1, 6);
      firmsDate = fireDate(rng, plan.year);
      break;
    case 'logging':
      dNdvi = rng.range(-0.45, -0.18);
      dNbr = rng.range(-0.36, -0.12);
      dNdbi = plan.construction ? rng.range(0.11, 0.2) : rng.range(-0.02, 0.07);
      dBright = plan.fail === 'brightness' ? rng.range(0.008, 0.024) : rng.range(0.033, 0.09);
      break;
    case 'natural_degradation':
      if (plan.drought) before = r2(rng.range(0.46, 0.53));
      dNdvi = plan.drought ? rng.range(-0.14, -0.09) : rng.range(-0.22, -0.09);
      dNbr = rng.range(-0.2, -0.07);
      dNdbi = rng.range(-0.01, 0.05);
      dBright = plan.fail === 'brightness' ? rng.range(0.031, 0.045) : rng.range(-0.015, 0.024);
      break;
  }
  return {
    ndvi_before: before,
    ndvi_after: r2(before + r2(dNdvi)),
    d_ndvi: r2(dNdvi),
    d_nbr: r2(dNbr),
    d_ndbi: r2(dNdbi),
    d_brightness: r2(dBright),
    firms_count: firms,
    firms_nearest_date: firmsDate,
  };
}

/** Terrain values drawn so the priority score lands in the planned level. */
function terrain(rng: Rng, plan: Plan, fixedScore: number) {
  const [lo, hi] = plan.level === 'High' ? [5, 7] : plan.level === 'Medium' ? [3, 4] : [0, 2];
  const kMin = Math.max(0, lo - fixedScore);
  const kMax = Math.min(2, hi - fixedScore);
  if (kMin > kMax) throw new Error(`plan ${plan.year} ${plan.cause} ${plan.region}: level ${plan.level} unreachable`);
  const k = rng.int(kMin, kMax);
  const slopeOn = k === 2 || (k === 1 && rng.chance(0.5));
  const waterOn = k === 2 || (k === 1 && !slopeOn);
  const aspect = rng.normal() * 75 * (Math.PI / 180); // forests prefer north-facing slopes
  return {
    slope_deg: round(slopeOn ? rng.range(25.5, 39.5) : rng.range(6, 24.4), 1),
    dist_water_m: round(waterOn ? rng.range(45, 480) : rng.range(560, 2600), 1),
    dist_road_m: round(
      plan.construction ? rng.range(15, 120) : plan.shape === 'strip' ? rng.range(10, 160) : rng.range(140, 2400),
      1,
    ),
    elev_m: plan.region === 'BOS' ? rng.int(1250, 2350) : rng.int(1750, 2600),
    northness: round(Math.cos(aspect), 2),
  };
}

function hansen(rng: Rng, plan: Plan, ha: number): { hansen_overlap: number; hansen_year: number | null } {
  const p = plan.cause === 'fire' ? 0.85 : plan.cause === 'logging' ? 0.7 : 0.25;
  if (ha < 0.1 || !rng.chance(p)) return { hansen_overlap: 0, hansen_year: null };
  const ov = plan.cause === 'natural_degradation' ? rng.range(0.05, 0.3) : rng.range(0.25, 0.9);
  return { hansen_overlap: round(ov, 2), hansen_year: rng.chance(0.7) ? plan.year : Math.max(2019, plan.year - 1) };
}

interface Built {
  plan: Plan;
  feature: PatchFeature;
  detail: PatchDetail;
}

function makeSeries(rng: Rng, p: PatchProps, nbrBefore: number, nullYear: number | null, drought: boolean): SeriesPoint[] {
  const nbrAfter = nbrBefore + p.d_nbr;
  const extra = rng.int(0, 3);
  const [nPrev, nBreak] = rng.chance(0.5) ? [p.n_obs_min, p.n_obs_min + extra] : [p.n_obs_min + extra, p.n_obs_min];
  const out: SeriesPoint[] = [];
  for (let y = BASE_YEAR; y <= 2025; y++) {
    if (y === nullYear) {
      out.push({ year: y, ndvi: null, nbr: null, n_obs: rng.int(0, 1) });
      continue;
    }
    let ndvi: number;
    let nbr: number;
    let n: number;
    if (y === p.year - 1) {
      ndvi = p.ndvi_before;
      nbr = nbrBefore;
      n = nPrev;
    } else if (y === p.year) {
      ndvi = p.ndvi_after;
      nbr = nbrAfter;
      n = nBreak;
    } else if (y < p.year) {
      ndvi = p.ndvi_before + rng.range(-0.03, 0.03);
      nbr = nbrBefore + rng.range(-0.03, 0.03);
      n = rng.int(2, 9);
    } else {
      const dt = y - p.year;
      // share of the drop recovered: drought browning comes back, burns regrow, clearings stay, degradation goes on
      const rec = drought
        ? 0.8
        : p.presumed_cause === 'fire'
          ? Math.min(0.55, 0.14 * dt)
          : p.presumed_cause === 'logging'
            ? Math.min(0.2, 0.05 * dt)
            : -0.12 * dt;
      ndvi = p.ndvi_after - p.d_ndvi * rec + rng.range(-0.02, 0.02);
      nbr = nbrAfter - p.d_nbr * rec + rng.range(-0.02, 0.02);
      n = rng.int(2, 9);
    }
    out.push({ year: y, ndvi: round(clamp(ndvi, -0.2, 1), 3), nbr: round(clamp(nbr, -1, 1), 3), n_obs: n });
  }
  return out;
}

function buildPatches(world: World): Built[] {
  const rng = new Rng(SEED);
  const geoms = new Map<Plan, AreaGeom>();
  // the example first: it is fixed, the others keep their distance from it
  const exPlan = PLAN.find((p) => p.shape === 'example') as Plan;
  const exGeom = exampleGeom();
  geoms.set(exPlan, exGeom);
  const [exLon, exLat] = planarCentroid(exGeom);
  world.placed.push({ lon: exLon, lat: exLat });
  for (const plan of PLAN) {
    if (plan.shape === 'example') continue;
    const g = placePatch(rng, plan, world);
    geoms.set(plan, g);
    const [lon, lat] = planarCentroid(g);
    world.placed.push({ lon, lat });
  }

  // ids: MOCK-<year>-<4 digits>, unique
  const used = new Set<string>([EXAMPLE.id]);
  const ids = new Map<Plan, string>([[exPlan, EXAMPLE.id]]);
  for (const plan of PLAN) {
    if (ids.has(plan)) continue;
    let id = '';
    do id = `MOCK-${plan.year}-${String(rng.int(1, 399)).padStart(4, '0')}`;
    while (used.has(id));
    used.add(id);
    ids.set(plan, id);
  }

  // 4 patches get one summer without enough clear scenes (ndvi/nbr null)
  const gapPlans = new Set<Plan>();
  while (gapPlans.size < 4) {
    const p = rng.pick(PLAN);
    if (p.shape !== 'example') gapPlans.add(p);
  }

  const built: Built[] = [];
  for (const plan of PLAN) {
    const geometry = geoms.get(plan) as AreaGeom;
    const id = ids.get(plan) as string;
    const [clon, clat] = planarCentroid(geometry);
    const district = world.districts.find((d) => pointInGeom(clon, clat, d.geom))?.name;
    if (!district) throw new Error(`${id}: centroid outside both districts`);
    const protectedArea = parkAt(world, clon, clat);
    const areaHa = geomAreaM2(geometry) / 10_000;

    let props: PatchProps;
    if (plan.shape === 'example') {
      props = { ...EXAMPLE };
      if (Math.abs(areaHa - props.area) > 0.0005) throw new Error(`${id}: rectangle is ${areaHa} ha`);
      if (props.district !== district || props.protected_area !== protectedArea)
        throw new Error(`${id}: brief says ${props.district}/${props.protected_area}, outlines say ${district}/${protectedArea}`);
    } else {
      const sp = spectral(rng, plan);
      const persistence: PatchProps['persistence'] = plan.year >= 2025 || plan.drought ? 'unconfirmed' : 'confirmed';
      const cause_detail = plan.construction ? 'construction' : null;
      const checks = checklist({ ...sp, presumed_cause: plan.cause, cause_detail, persistence, year: plan.year });
      const cause_conf = confidence(plan.cause, checks);
      const area = round(areaHa, 4);
      const fixed = priority({ protected_area: protectedArea, slope_deg: 0, dist_water_m: 1e9, year: plan.year, area, cause_conf });
      const t = terrain(rng, plan, fixed.score);
      const h = hansen(rng, plan, area);
      const yc =
        plan.cause === 'fire' ? rng.range(0.74, 0.95) : plan.cause === 'logging' ? rng.range(0.62, 0.93) : rng.range(0.5, 0.74);
      const pr = priority({ protected_area: protectedArea, slope_deg: t.slope_deg, dist_water_m: t.dist_water_m, year: plan.year, area, cause_conf });
      if (pr.level !== plan.level) throw new Error(`${id}: planned ${plan.level}, got ${pr.level} (${pr.score})`);
      // same key order as PatchProps
      props = {
        id,
        year: plan.year,
        area,
        presumed_cause: plan.cause,
        district,
        protected_area: protectedArea,
        dist_road_m: t.dist_road_m,
        dist_water_m: t.dist_water_m,
        elev_m: t.elev_m,
        slope_deg: t.slope_deg,
        northness: t.northness,
        priority_score: pr.score,
        priority_level: pr.level,
        priority_reasons: pr.reasons,
        year_window: `${plan.year - 1}-07..${plan.year}-08`,
        year_conf: round(yc, 2),
        persistence,
        month_window: null,
        cause_detail,
        cause_conf,
        ndvi_before: sp.ndvi_before,
        ndvi_after: sp.ndvi_after,
        d_ndvi: sp.d_ndvi,
        d_nbr: sp.d_nbr,
        d_ndbi: sp.d_ndbi,
        d_brightness: sp.d_brightness,
        firms_count: sp.firms_count,
        firms_nearest_date: sp.firms_nearest_date,
        hansen_overlap: h.hansen_overlap,
        hansen_year: h.hansen_year,
        n_obs_min: rng.int(2, 9),
        method_version: METHOD_VERSION,
      };
      if (plan.drought) props.flags = ['possible_grass_drought'];
    }

    // the rule implementation must reproduce the brief's example exactly
    const check = priority(props);
    if (check.score !== props.priority_score || check.level !== props.priority_level || check.reasons !== props.priority_reasons)
      throw new Error(`${id}: priority mismatch ${JSON.stringify(check)}`);
    const items = checklist(props);
    if (confidence(props.presumed_cause, items) !== props.cause_conf) throw new Error(`${id}: confidence mismatch`);

    const nbrBefore = round(rng.range(0.32, 0.55), 3);
    let nullYear: number | null = null;
    if (gapPlans.has(plan)) {
      const options = [];
      for (let y = BASE_YEAR; y <= 2025; y++) if (y !== plan.year - 1 && y !== plan.year) options.push(y);
      nullYear = rng.pick(options);
    }
    const feature: PatchFeature = { type: 'Feature', geometry: geometry as PatchFeature['geometry'], properties: props };
    built.push({
      plan,
      feature,
      detail: {
        feature,
        series: makeSeries(rng, props, nbrBefore, nullYear, !!plan.drought),
        break_year: props.year,
        checklist: items,
      },
    });
  }
  return built;
}

// ================================================================ raster model (forest, no data, ΔNDVI)

function rasterBase(): RasterModel {
  return {
    note: 'DEV ONLY. Parameters of the procedural mock tiles (mock/tiles.ts). Written by mock/generate.ts.',
    forest: { seed: 9137, scale_km: 5, octaves: 6, threshold: 0 },
    dndvi: { seed: 4421, scale_km: 3, amplitude: 0.07 },
    lowlands: [
      // Zaamin: steppe and fields north of the Turkestan range foothills
      { box: [67.8, 39.3, 68.9, 40.4], axis: 'lat', from: 39.74, to: 39.86, penalty: 0.8 },
      // Bostanlyk: the Chirchik valley floor around Gazalkent
      { box: [69.5, 41.1, 69.95, 41.8], axis: 'lon', from: 69.9, to: 69.72, penalty: 0.6 },
    ],
    bumps: [],
    nodata: [],
  };
}

function placeHoles(rng: Rng, world: World, patches: Built[]): NoDataHole[] {
  const bos = unitByName(world.districts, 'Bostanlyk');
  const zaa = unitByName(world.districts, 'Zaamin');
  const specs: { unit: Unit; box: BBox; years: number[] }[] = [
    { unit: bos, box: BOS_BOX, years: [2018, 2025] },
    { unit: bos, box: BOS_BOX, years: [2025] },
    { unit: bos, box: geomBBox(bos.geom), years: [2018, 2025] },
    { unit: bos, box: geomBBox(bos.geom), years: [2018] },
    { unit: zaa, box: ZAA_BOX, years: [2018, 2025] },
    { unit: zaa, box: geomBBox(zaa.geom), years: [2018, 2025] },
  ];
  const centres = patches.map((b) => {
    const [lon, lat] = planarCentroid(b.feature.geometry);
    return { lon, lat };
  });
  const holes: NoDataHole[] = [];
  for (const s of specs) {
    for (let i = 0; i < 20000; i++) {
      const lon = rng.range(s.box[0], s.box[2]);
      const lat = rng.range(s.box[1], s.box[3]);
      if (!pointInGeom(lon, lat, s.unit.geom) || distToBoundaryM(lon, lat, s.unit.geom) < 1500) continue;
      if (world.water.some((w) => pointInGeom(lon, lat, w) || distToBoundaryM(lon, lat, w) < 1200)) continue;
      if (centres.some((c) => distM(c, lon, lat) < 2300)) continue;
      if (holes.some((h) => distM(h, lon, lat) < 4000)) continue;
      const rx = round(rng.range(450, 1000), 0);
      holes.push({ lon: round(lon, 5), lat: round(lat, 5), rx_m: rx, ry_m: round(rx * rng.range(0.5, 0.85), 0), rot_deg: round(rng.range(0, 180), 0), years: s.years });
      break;
    }
  }
  return holes;
}

interface Cell {
  score: number;
  m2: number;
  district: number;
  park: number;
  nd18: boolean;
}

/** Samples both districts on a 200 m grid; cells on water are skipped. */
function sampleCells(world: World, model: RasterModel): Cell[] {
  const STEP = 200;
  const cells: Cell[] = [];
  world.districts.forEach((d, di) => {
    const bb = geomBBox(d.geom);
    const latc = (bb[1] + bb[3]) / 2;
    const dlat = STEP / mPerDegLat(latc);
    const dlon = STEP / mPerDegLon(latc);
    const cols = Math.ceil((bb[2] - bb[0]) / dlon);
    const rows = Math.ceil((bb[3] - bb[1]) / dlat);
    const toGrid = (g: AreaGeom): Float64Array[][] =>
      polygonsOf(g).map((p) =>
        p.map((r) => {
          const a = new Float64Array(r.length * 2);
          r.forEach((c, i) => {
            a[2 * i] = (c[0] - bb[0]) / dlon;
            a[2 * i + 1] = (bb[3] - c[1]) / dlat;
          });
          return a;
        }),
      );
    const inside = new Uint8Array(cols * rows);
    for (const rings of toGrid(d.geom)) fillRings(inside, cols, rows, rings, 1);
    const park = new Int16Array(cols * rows).fill(-1);
    world.parks.forEach((p, k) => {
      for (const rings of toGrid(p.geom)) fillRings(park, cols, rows, rings, k);
    });
    const wet = new Uint8Array(cols * rows);
    for (const w of world.water) for (const rings of toGrid(w)) fillRings(wet, cols, rows, rings, 1);
    const holes18 = model.nodata.filter((h) => h.years.includes(2018));
    for (let r = 0; r < rows; r++) {
      const lat = bb[3] - (r + 0.5) * dlat;
      const m2 = dlon * mPerDegLon(lat) * dlat * mPerDegLat(lat);
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c;
        if (!inside[i] || wet[i]) continue;
        const lon = bb[0] + (c + 0.5) * dlon;
        cells.push({
          score: forestScore(model, lon, lat),
          m2,
          district: di,
          park: park[i],
          nd18: holes18.some((h) => inHole(h, lon, lat)),
        });
      }
    }
  });
  return cells;
}

// ================================================================ meta, stats, validation, labels

type LegendOut = LegendItem & { pattern?: 'hatch' };
/** LayerInfo plus the additive fields of brief v1.1 (tileSize, zoom range, bounds, legend kind). */
type LayerOut = LayerInfo & {
  legend: LegendOut[];
  tileSize: 256;
  minzoom: number;
  maxzoom: number;
  bounds: BBox;
  legend_kind: 'categorical' | 'gradient';
};
type MetaOut = Omit<Meta, 'layers' | 'sensor'> & { layers: LayerOut[]; sensor: Meta['sensor'] & { caption: string } };
type UnitStats = {
  unit: string;
  unit_type: UnitKind;
  forest_2018_ha: number;
  forest_2025_ha: number;
  analysed_share: number;
};
type StatsOut = Stats & { units: UnitStats[] };

const FALLBACK_YEAR_RAMP = ['#9a2068', '#b1387b', '#c84e8f', '#df63a4', '#e984b6', '#f2a3c8', '#f9c2db'];

/** YEAR_RAMP from src/lib/colors.ts, so the loss_year legend and the UI palette are the same hex values. */
async function yearRamp(): Promise<string[]> {
  try {
    const src = await readFile(join(HERE, '..', 'src', 'lib', 'colors.ts'), 'utf8');
    const m = /YEAR_RAMP\s*=\s*\[([^\]]*)\]/.exec(src);
    const hexes = m ? [...m[1].matchAll(/['"](#[0-9a-fA-F]{6})['"]/g)].map((x) => x[1].toLowerCase()) : [];
    if (hexes.length === YEARS.length) return hexes;
  } catch {
    // fall through
  }
  console.warn('  YEAR_RAMP not found in src/lib/colors.ts, using the built-in copy');
  return FALLBACK_YEAR_RAMP;
}

// The true-colour mock tiles are procedural (mock/tiles.ts): no third-party imagery in dev either.
const EOX_ATTRIBUTION = 'Mock true-colour layer generated for development (not Sentinel-2 imagery)';
const MOCK_ATTRIBUTION = 'Mock layer generated for development';

function buildMeta(world: World, ramp: string[]): MetaOut {
  let bounds = geomBBox(world.districts[0].geom);
  for (const d of world.districts) bounds = bboxUnion(bounds, geomBBox(d.geom));
  const b: BBox = [
    Math.floor(bounds[0] * 100) / 100,
    Math.floor(bounds[1] * 100) / 100,
    Math.ceil(bounds[2] * 100) / 100,
    Math.ceil(bounds[3] * 100) / 100,
  ];
  const forestLegend: LegendOut[] = [
    { value: '1', color: '#3f9b6a', label: 'Forest' },
    { value: '0', color: 'transparent', label: 'Non-forest' },
    { value: 'nodata', color: '#87938b', label: 'No data', pattern: 'hatch' },
  ];
  const layer = (
    id: string,
    title: string,
    legend: LegendOut[],
    legend_kind: LayerOut['legend_kind'],
    attribution: string,
    minzoom: number,
    maxzoom: number,
  ): LayerOut => ({
    id,
    title,
    tiles: `/tiles/${id}/{z}/{x}/{y}.png`,
    legend,
    attribution,
    tileSize: 256,
    minzoom,
    maxzoom,
    bounds: b,
    legend_kind,
  });
  return {
    districts: { type: 'FeatureCollection', features: world.districts.map((d) => d.feature) },
    protected_areas: { type: 'FeatureCollection', features: world.parks.map((p) => p.feature) },
    years: { base: BASE_YEAR, loss: YEARS },
    sensor: {
      name: 'Sentinel-2',
      level: 'L1C',
      window: 'Jul–Aug', // as `archa serve` sends it; the years are in the caption
      area_crs: 'EPSG:32642',
      caption: 'Sentinel-2 L1C, Jul–Aug 2018 and 2025, areas in EPSG:32642',
    },
    layers: [
      layer('truecolor_2018', 'True colour 2018', [], 'categorical', EOX_ATTRIBUTION, 5, 16),
      layer('truecolor_2025', 'True colour 2025', [], 'categorical', EOX_ATTRIBUTION, 5, 16),
      layer('forest_2018', 'Forest 2018', forestLegend, 'categorical', MOCK_ATTRIBUTION, 5, 16),
      layer('forest_2025', 'Forest 2025', forestLegend, 'categorical', MOCK_ATTRIBUTION, 5, 16),
      layer(
        'loss_year',
        'Loss by year',
        YEARS.map((y, i) => ({ value: String(y), color: ramp[i], label: String(y) })),
        'categorical',
        MOCK_ATTRIBUTION,
        5,
        16,
      ),
      layer(
        'dndvi_2018_2025',
        'ΔNDVI 2018→2025',
        [
          { value: '-0.4', color: '#d7303f', label: '≤ −0.30' },
          { value: '-0.15', color: '#f08a7e', label: '−0.15' },
          { value: '0', color: '#3a3f3c', label: '0' },
          { value: '0.15', color: '#7fd18b', label: '+0.15' },
          { value: '0.4', color: '#1f9e4a', label: '≥ +0.30' },
        ],
        'gradient',
        MOCK_ATTRIBUTION,
        5,
        16,
      ),
      layer(
        'hansen_loss',
        'Hansen loss 2019–2025',
        [{ value: '1', color: '#f2f3ee', label: 'Hansen GFC loss' }],
        'categorical',
        MOCK_ATTRIBUTION,
        5,
        16,
      ),
    ],
    priority_rule: PRIORITY_RULE,
    method_version: METHOD_VERSION,
    build: { commit: 'mock', built_at: new Date().toISOString() },
    attribution: [
      'Copernicus Sentinel-2 data (mock: layers generated for development)',
      'Boundaries © OpenStreetMap contributors, ODbL 1.0',
      'Hansen/UMD/Google/USGS/NASA Global Forest Change (mock layer)',
      EOX_ATTRIBUTION,
    ],
  };
}

function sumHa(fs: readonly PatchFeature[]): number {
  return round(
    fs.reduce((s, f) => s + f.properties.area, 0),
    4,
  );
}

function buildStats(world: World, features: PatchFeature[], cells: Cell[], threshold: number): StatsOut {
  const unitForest = (pred: (c: Cell) => boolean): number =>
    round(cells.reduce((s, c) => (pred(c) && !c.nd18 && c.score >= threshold ? s + c.m2 : s), 0) / 10_000, 2);
  const GAIN = 0.0002; // small regrowth share, so forest_2025 = forest_2018 − loss + gain
  const units: UnitStats[] = [];
  world.districts.forEach((d, di) => {
    const f18 = unitForest((c) => c.district === di);
    const loss = sumHa(features.filter((f) => f.properties.district === d.name));
    units.push({
      unit: d.name,
      unit_type: 'district',
      forest_2018_ha: f18,
      forest_2025_ha: round(f18 - loss + f18 * GAIN, 2),
      analysed_share: ANALYSED[d.name] ?? 0.93,
    });
  });
  world.parks.forEach((p, pi) => {
    const f18 = unitForest((c) => c.park === pi);
    const loss = sumHa(features.filter((f) => f.properties.protected_area === p.name));
    units.push({
      unit: p.name,
      unit_type: 'protected_area',
      forest_2018_ha: f18,
      forest_2025_ha: round(f18 - loss + f18 * GAIN, 2),
      analysed_share: ANALYSED[p.name] ?? 0.93,
    });
  });
  const districtUnits = units.filter((u) => u.unit_type === 'district');
  const forest18 = round(
    districtUnits.reduce((s, u) => s + u.forest_2018_ha, 0),
    2,
  );
  const loss = sumHa(features);
  const by_unit: Stats['by_unit'] = [];
  for (const u of units)
    for (const y of YEARS)
      by_unit.push({
        unit: u.unit,
        unit_type: u.unit_type,
        year: y,
        loss_ha: sumHa(
          features.filter(
            (f) => f.properties.year === y && (u.unit_type === 'district' ? f.properties.district : f.properties.protected_area) === u.unit,
          ),
        ),
      });
  return {
    summary: {
      forest_2018_ha: forest18,
      forest_2025_ha: round(forest18 - loss + forest18 * GAIN, 2),
      loss_ha: loss,
      // percent of the 2018 forest, 0–100 (0.07 means 0.07 %)
      loss_pct_forest_2018: round((100 * loss) / forest18, 4),
      patches: features.length,
      analysed_share: 0.93,
    },
    by_year: YEARS.map((y) => {
      const fs = features.filter((f) => f.properties.year === y);
      return { year: y, loss_ha: sumHa(fs), patches: fs.length };
    }),
    by_cause: CAUSES.map((c) => {
      const fs = features.filter((f) => f.properties.presumed_cause === c);
      return { cause: c, loss_ha: sumHa(fs), patches: fs.length };
    }),
    units,
    by_unit,
  };
}

/** Wilson score interval, 95 %. */
function wilson(k: number, n: number): [number, number] {
  const z = 1.96;
  const p = k / n;
  const den = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / den;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / den;
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}

function measured(k: number, n: number): Metric {
  const [lo, hi] = wilson(k, n);
  return { value: round(k / n, 3), lo: round(lo, 3), hi: round(hi, 3), k, n, status: 'measured' };
}

/** F1 from two measured metrics; the interval combines the lower and the upper bounds (no k/n for F1). */
function f1(p: Metric, r: Metric): Metric {
  const h = (a: number | null, b: number | null) => (a !== null && b !== null && a + b > 0 ? (2 * a * b) / (a + b) : null);
  const value = h(p.value, r.value);
  if (p.status !== 'measured' || r.status !== 'measured' || value === null)
    return { value: null, lo: null, hi: null, status: 'not_measured' };
  return { value: round(value, 3), lo: round(h(p.lo, r.lo) ?? 0, 3), hi: round(h(p.hi, r.hi) ?? 0, 3), status: 'measured' };
}

const NOT_MEASURED: Metric = { value: null, lo: null, hi: null, status: 'not_measured' };

function buildValidation(): Validation {
  // Same 400 points for every version; 90 of them show loss on the reference imagery.
  const versions: { version: 'baseline' | 'improved' | 'hansen'; tp: number; fp: number; fn: number; unc: number }[] = [
    { version: 'baseline', tp: 61, fp: 29, fn: 29, unc: 11 },
    { version: 'improved', tp: 68, fp: 14, fn: 22, unc: 9 },
    { version: 'hansen', tp: 44, fp: 9, fn: 46, unc: 7 },
  ];
  const loss = versions.map((v) => {
    const precision = measured(v.tp, v.tp + v.fp);
    const recall = measured(v.tp, v.tp + v.fn);
    return {
      version: v.version,
      precision,
      recall,
      f1: f1(precision, recall),
      counts: { correct: v.tp, false_alarms: v.fp, misses: v.fn, uncertain: v.unc },
    };
  });
  // by district; the sums equal the totals above
  const byDistrict: { district: string; version: string; tp: number; fp: number; fn: number }[] = [
    { district: 'Bostanlyk', version: 'baseline', tp: 44, fp: 20, fn: 20 },
    { district: 'Bostanlyk', version: 'improved', tp: 49, fp: 10, fn: 15 },
    { district: 'Bostanlyk', version: 'hansen', tp: 33, fp: 6, fn: 31 },
    { district: 'Zaamin', version: 'baseline', tp: 17, fp: 9, fn: 9 },
    { district: 'Zaamin', version: 'improved', tp: 19, fp: 4, fn: 7 },
    { district: 'Zaamin', version: 'hansen', tp: 11, fp: 3, fn: 15 },
  ];
  const loss_by_district = byDistrict.map((d) => {
    // Hansen flags only 14 points in Zaamin: too few for a precision estimate
    const precision: Metric =
      d.tp + d.fp < 15 ? { value: null, lo: null, hi: null, n: d.tp + d.fp, status: 'n_too_small' } : measured(d.tp, d.tp + d.fp);
    const recall = measured(d.tp, d.tp + d.fn);
    return { district: d.district, version: d.version, precision, recall, f1: f1(precision, recall) };
  });
  const mask = (product: string, kUa: number, nUa: number, kPa: number | null, nPa: number) => {
    const ua = measured(kUa, nUa);
    const pa = kPa === null ? NOT_MEASURED : measured(kPa, nPa);
    return { product, ua, pa, f1: f1(ua, pa) };
  };
  return {
    loss,
    loss_by_district,
    forest_mask: [
      mask('Archa forest mask', 171, 188, 171, 194),
      mask('Hansen GFC treecover2000 ≥ 30%', 142, 165, 142, 194),
      mask('ESA WorldCover 2021', 126, 141, 126, 194),
      // the Dynamic World labels of the forest reference points were not exported in time
      mask('Dynamic World 2025', 104, 124, null, 194),
    ],
    sparse_canopy: [
      { product: 'ESA WorldCover 2021', missed_share: { value: 0.38, lo: 0.27, hi: 0.5, k: 19, n: 50, status: 'measured' } },
    ],
    n_points: 400,
    labels_csv: '/api/files/labels.csv',
    limitations: [
      'Sentinel-2 L1C is top-of-atmosphere reflectance: without atmospheric correction, index thresholds can shift between summers.',
      'Only July–August scenes are used, so loss that regrows within a year, or happens and recovers outside summer, can be missed.',
      'Patches smaller than about 0.1 ha (ten Sentinel-2 pixels) are below the reliable detection size.',
      'Causes are presumed from spectral rules and FIRMS hotspots; none has been confirmed in the field yet.',
      'Reference labels come from photo-interpretation of satellite and high-resolution imagery, not from field visits; points marked unclear are left out of the metrics.',
      'Sparse juniper canopy on dry slopes often falls below every forest mask, so loss there is undercounted.',
    ],
    command: 'archa validate --labels data/labels/labels_v1.csv --out runs/2026-12-05',
  };
}

/** A small sample in the format of labels_template.csv (the real file has one row per validation point). */
function labelsCsv(rng: Rng): string {
  const header =
    'point_id,class_2025,class_2018,sublabel,crown_cover,loss_2018_2025,loss_year,loss_cause,imagery_source,imagery_dates,confidence,labeler,comment';
  const rows: string[] = [header];
  const stable: [string, string, string][] = [
    ['11', '', '10-30'],
    ['11', 'elfin', '<10'],
    ['12', '', '>60'],
    ['12', 'riparian', '30-60'],
    ['21', '', '10-30'],
    ['41', '', '<10'],
    ['42', '', '<10'],
    ['51', '', '<10'],
    ['31', 'terrace', '30-60'],
    ['53', 'reed', '<10'],
  ];
  const lossTo = ['41', '51', '52', '21'];
  const causes = ['logging', 'construction', 'fire', 'degradation', 'unclear'];
  const sources = ['s2', 'esri_wayback', 'google_earth', 'esri_wayback+google_earth'];
  const date = (y: number) => `${y}-0${rng.int(7, 8)}-${String(rng.int(1, 28)).padStart(2, '0')}`;
  for (let i = 1; i <= 40; i++) {
    const kind = i % 10 < 6 ? 'no' : i % 10 < 9 ? 'yes' : 'unclear';
    const conf = rng.pick(['high', 'medium', 'medium', 'low']);
    const src = rng.pick(sources);
    const dates = `${date(2025)}; ${date(2018)}`;
    const id = `MOCK-P${String(i).padStart(3, '0')}`;
    if (kind === 'no') {
      const [cls, sub, cover] = rng.pick(stable);
      rows.push([id, cls, 'same', sub, cover, 'no', '', '', src, dates, conf, 'mock', 'mock label for UI development'].join(','));
    } else if (kind === 'yes') {
      const to = rng.pick(lossTo);
      rows.push(
        [id, to, rng.pick(['11', '12']), '', '<10', 'yes', String(rng.int(2019, 2025)), rng.pick(causes), src, dates, conf, 'mock', 'mock label for UI development'].join(','),
      );
    } else {
      rows.push([id, '21', '12', '', '10-30', 'unclear', '', '', src, dates, 'low', 'mock', 'mock label: canopy thinning or shadow'].join(','));
    }
  }
  return rows.join('\n') + '\n';
}

// ================================================================ self-check

const PROP_TYPES: Record<string, string> = {
  id: 'string',
  year: 'integer',
  area: 'number',
  presumed_cause: 'cause',
  district: 'string',
  protected_area: 'string|null',
  dist_road_m: 'number',
  dist_water_m: 'number',
  elev_m: 'number',
  slope_deg: 'number',
  northness: 'number',
  priority_score: 'integer',
  priority_level: 'level',
  priority_reasons: 'string',
  year_window: 'string',
  year_conf: 'number',
  persistence: 'persistence',
  month_window: 'string|null',
  cause_detail: 'construction|null',
  cause_conf: 'conf',
  ndvi_before: 'number',
  ndvi_after: 'number',
  d_ndvi: 'number',
  d_nbr: 'number',
  d_ndbi: 'number',
  d_brightness: 'number',
  firms_count: 'integer',
  firms_nearest_date: 'string|null',
  hansen_overlap: 'number',
  hansen_year: 'integer|null',
  n_obs_min: 'integer',
  method_version: 'string',
};
const OPTIONAL_TYPES: Record<string, string> = {
  lost_type: 'number',
  lost_type_share: 'number',
  lost_type_p: 'number',
  type_2025: 'number',
  flags: 'string[]',
};

function typeOk(v: unknown, t: string): boolean {
  switch (t) {
    case 'string':
      return typeof v === 'string';
    case 'number':
      return typeof v === 'number' && Number.isFinite(v);
    case 'integer':
      return Number.isInteger(v);
    case 'string|null':
      return v === null || typeof v === 'string';
    case 'integer|null':
      return v === null || Number.isInteger(v);
    case 'cause':
      return v === 'logging' || v === 'fire' || v === 'natural_degradation';
    case 'level':
      return v === 'High' || v === 'Medium' || v === 'Low';
    case 'conf':
      return v === 'high' || v === 'medium' || v === 'low';
    case 'persistence':
      return v === 'confirmed' || v === 'unconfirmed';
    case 'construction|null':
      return v === null || v === 'construction';
    case 'string[]':
      return Array.isArray(v) && v.every((x) => typeof x === 'string');
  }
  return false;
}

function selfCheck(built: Built[], stats: StatsOut, world: World): string[] {
  const errors: string[] = [];
  const err = (m: string) => errors.push(m);
  const ids = new Set<string>();
  for (const { feature, detail } of built) {
    const p = feature.properties as unknown as Record<string, unknown>;
    const id = String(p.id);
    for (const [k, t] of Object.entries(PROP_TYPES)) if (!(k in p) || !typeOk(p[k], t)) err(`${id}: ${k} should be ${t}, got ${JSON.stringify(p[k])}`);
    for (const k of Object.keys(p))
      if (!(k in PROP_TYPES) && !(k in OPTIONAL_TYPES && typeOk(p[k], OPTIONAL_TYPES[k]))) err(`${id}: unexpected property ${k}`);
    const pp = feature.properties;
    if (!/^MOCK-\d{4}-\d{4}$/.test(pp.id) || pp.id.slice(5, 9) !== String(pp.year)) err(`${id}: bad id`);
    if (ids.has(pp.id)) err(`${id}: duplicate id`);
    ids.add(pp.id);
    if (!YEARS.includes(pp.year)) err(`${id}: year ${pp.year}`);
    const area = geomAreaM2(feature.geometry) / 10_000;
    if (Math.abs(area - pp.area) > 0.0006) err(`${id}: area ${pp.area} vs geometry ${area}`);
    const [clon, clat] = planarCentroid(feature.geometry);
    if (parkAt(world, clon, clat) !== pp.protected_area) err(`${id}: protected_area by centroid`);
    if (!pointInGeom(clon, clat, unitByName(world.districts, pp.district).geom)) err(`${id}: district`);
    if (pp.ndvi_after !== round(pp.ndvi_before + pp.d_ndvi, 2)) err(`${id}: ndvi_after`);
    if (pp.presumed_cause === 'fire' && (pp.d_nbr > -0.27 || pp.firms_count < 1 || !pp.firms_nearest_date)) err(`${id}: fire evidence`);
    if (pp.presumed_cause !== 'fire' && (pp.firms_count !== 0 || pp.firms_nearest_date !== null)) err(`${id}: FIRMS`);
    if ((pp.hansen_overlap === 0) !== (pp.hansen_year === null)) err(`${id}: hansen`);
    if (pp.year_window !== `${pp.year - 1}-07..${pp.year}-08`) err(`${id}: year_window`);
    if (detail.series.length !== 8 || detail.break_year !== pp.year) err(`${id}: series`);
    if (detail.checklist.length < 3 || detail.checklist.length > 5) err(`${id}: checklist size`);
    if (JSON.stringify(detail.feature) !== JSON.stringify(feature)) err(`${id}: detail feature differs`);
  }
  const fs = built.map((b) => b.feature);
  for (const y of YEARS) if (fs.filter((f) => f.properties.year === y).length < 2) err(`year ${y}: < 2 patches`);
  const by = (c: Cause) => fs.filter((f) => f.properties.presumed_cause === c).length;
  if (by('logging') !== 14 || by('fire') !== 7 || by('natural_degradation') !== 7) err('cause mix');
  if (fs.filter((f) => f.geometry.type === 'MultiPolygon').length !== 2) err('MultiPolygon count');
  if (fs.filter((f) => f.properties.area < 0.1).length !== 2) err('small patch count');
  if (fs.filter((f) => f.properties.flags?.includes('possible_grass_drought')).length !== 2) err('flags');
  const s = stats.summary;
  if (s.patches !== fs.length) err('stats.patches');
  if (Math.abs(stats.by_year.reduce((a, b) => a + b.loss_ha, 0) - s.loss_ha) > 1e-6) err('stats.by_year sum');
  if (Math.abs(stats.by_cause.reduce((a, b) => a + b.loss_ha, 0) - s.loss_ha) > 1e-6) err('stats.by_cause sum');
  if (stats.by_year.reduce((a, b) => a + b.patches, 0) !== s.patches) err('stats.by_year patches');
  return errors;
}

// ================================================================ main

async function main(): Promise<void> {
  await mkdir(join(DATA, 'patches'), { recursive: true });
  const { aoi, water } = await ensureOutlines();
  const units: Unit[] = aoi.features.map((f) => {
    const p = f.properties as unknown as UnitProps;
    return { name: p.name, kind: p.kind, geom: f.geometry, feature: f };
  });
  for (const u of units) console.log(`  ${u.kind.padEnd(15)} ${u.name.padEnd(28)} bbox ${geomBBox(u.geom).map((v) => v.toFixed(3)).join(', ')}`);
  if (ARGS.has('--aoi-only')) return;

  const world: World = {
    districts: units.filter((u) => u.kind === 'district'),
    parks: units.filter((u) => u.kind === 'protected_area'),
    water: water.features.map((f) => f.geometry),
    model: rasterBase(),
    placed: [],
  };
  unitByName(world.districts, 'Bostanlyk');
  unitByName(world.districts, 'Zaamin');

  console.log('Placing patches...');
  const built = buildPatches(world);
  const features = [...built].map((b) => b.feature).sort((a, b) => a.properties.id.localeCompare(b.properties.id));

  console.log('Forest model...');
  const rng = new Rng(SEED ^ 0x5bd1e995);
  const model = world.model;
  model.bumps = built.map((b) => {
    const [lon, lat] = planarCentroid(b.feature.geometry);
    const r = Math.sqrt((b.feature.properties.area * 10_000) / Math.PI);
    return { lon: round(lon, 6), lat: round(lat, 6), r_m: round(450 + 2.5 * r, 0), h: 0.6 };
  });
  model.nodata = placeHoles(rng, world, built);
  const cells = sampleCells(world, model);
  const valid = cells.filter((c) => !c.nd18).sort((a, b) => b.score - a.score);
  let acc = 0;
  let threshold = valid[valid.length - 1].score;
  for (const c of valid) {
    acc += c.m2;
    if (acc >= FOREST_2018_TARGET_HA * 10_000) {
      threshold = c.score;
      break;
    }
  }
  model.forest.threshold = round(threshold, 6);
  for (const b of built) {
    const [lon, lat] = planarCentroid(b.feature.geometry);
    if (forestScore(model, lon, lat) < model.forest.threshold) throw new Error(`${b.feature.properties.id}: not inside 2018 forest`);
  }

  const ramp = await yearRamp();
  const meta = buildMeta(world, ramp);
  const stats = buildStats(world, features, cells, model.forest.threshold);
  const validation = buildValidation();

  const errors = selfCheck(built, stats, world);
  if (errors.length) {
    for (const e of errors) console.error(`  ✗ ${e}`);
    throw new Error(`${errors.length} self-check error(s); nothing written`);
  }

  // write
  for (const f of await readdir(join(DATA, 'patches'))) if (f.endsWith('.json')) await rm(join(DATA, 'patches', f));
  for (const b of built) await writeJson(join('patches', `${b.feature.properties.id}.json`), b.detail);
  const sizes: Record<string, number> = {
    'patches.geojson': await writeJson('patches.geojson', { type: 'FeatureCollection', features } satisfies GeoJSON.FeatureCollection),
    'meta.json': await writeJson('meta.json', meta),
    'stats.json': await writeJson('stats.json', stats),
    'validation.json': await writeJson('validation.json', validation),
    'raster.json': await writeJson('raster.json', model),
  };
  const csv = labelsCsv(new Rng(SEED + 7));
  await writeFile(join(DATA, 'labels.csv'), csv, 'utf8');
  sizes['labels.csv'] = Buffer.byteLength(csv);

  // report
  console.log('\n  id               year cause                ha       level  pts  protected area');
  for (const f of [...features].sort((a, b) => a.properties.year - b.properties.year)) {
    const p = f.properties;
    console.log(
      `  ${p.id}  ${p.year} ${(p.presumed_cause + (p.cause_detail ? '*' : '')).padEnd(20)} ${p.area.toFixed(4).padStart(7)}  ${p.priority_level.padEnd(6)} ${String(p.priority_score).padStart(3)}  ${p.protected_area ?? '-'}${f.geometry.type === 'MultiPolygon' ? '  [multi]' : ''}${p.flags ? `  ${p.flags.join(',')}` : ''}`,
    );
  }
  const s = stats.summary;
  console.log(
    `\n  ${s.patches} patches, loss ${s.loss_ha} ha = ${s.loss_pct_forest_2018} % of forest 2018 (${s.forest_2018_ha} ha), forest 2025 ${s.forest_2025_ha} ha`,
  );
  console.log(`  forest threshold ${model.forest.threshold}, ${model.nodata.length} no-data holes`);
  console.log(`  ${built.length} patch detail files; ${Object.entries(sizes).map(([k, v]) => `${k} ${(v / 1024).toFixed(1)} KB`).join(', ')}`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
