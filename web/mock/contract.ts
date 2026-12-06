// DEV ONLY · MOCK DATA. Brings web/mock/data (written by generate.ts) to the shapes `archa serve` answers today,
// checked against the live server on 6 Dec 2026: field names, units, signs, nulls, layer ids and the export files.
// Every value stays synthetic or is derived from the mock patches. extras.ts builds the answers with no data file.
// Node-safe like shared.ts: erasable TypeScript only, relative imports with an explicit .ts extension.
import { strToU8 } from 'fflate';
import type {
  CauseGroup,
  ChecklistItem,
  LayerInfo,
  Meta,
  PatchCollection,
  PatchDetail,
  PatchFeature,
  PatchProps,
  SeriesPoint,
  Stats,
  StatsUnit,
  Thresholds,
  UnitCollection,
} from '../src/api/types.ts';
import { polygonCentroid } from '../src/lib/geo.ts';
import { clamp, geomAreaM2, localFrame, polygonsOf, round, toLocal, type AreaGeom } from './shared.ts';

/** Stable number in [0, 1) for a string, so derived fields stay the same between restarts. */
export function hash01(s: string, salt = 0): number {
  let h = (2166136261 ^ salt) >>> 0;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

// ---------------------------------------------------------------- meta

/** The server's layers, in its order: id, title, legend kind, ?v= of the tile URL. Legends are empty there too.
 *  The three funnel masks carry the team server's overview note and tile version 2 (app.py ANY_LAYERS, 6 Dec). */
const OVERVIEW = '. Overview zooms: a pixel is coloured when any 10 m cell inside it is flagged.';
const LAYERS: readonly [string, string, LayerInfo['legend_kind'], number][] = [
  ['truecolor_2018', 'True colour, summer 2018', 'categorical', 2],
  ['truecolor_2025', 'True colour, summer 2025', 'categorical', 2],
  ['forest_2018', 'Forest 2018', 'categorical', 1],
  ['forest_2025', 'Forest 2025', 'categorical', 1],
  ['dndvi_2018_2025', 'NDVI change 2018→2025', 'gradient', 2],
  ['loss_v3', 'Forest loss 2018→2025, held two summers (product)' + OVERVIEW, 'categorical', 2],
  ['loss_improved', 'Candidates on woody land (v2, mostly false alarms)' + OVERVIEW, 'categorical', 2],
  ['loss_2018_2025', 'Loss 2018→2025, NDVI only (baseline)' + OVERVIEW, 'categorical', 2],
  ['hansen_loss', 'Hansen loss 2019–2025', 'categorical', 1],
];

export const THRESHOLDS: Thresholds = { level: 'L1C', forest_ndvi: 0.385, loss_dndvi: -0.12, fit: { a: -0.02, b: 1.2 } };
/** AlphaEarth change above which a patch is in the "high" tier (synthetic). */
export const AI_THRESHOLDS: Record<string, number> = { Bostanlyk: 0.2, Zaamin: 0.3 };

const units = (fc: UnitCollection): UnitCollection => ({
  type: 'FeatureCollection',
  features: fc.features.map((f) => ({
    type: 'Feature',
    geometry: f.geometry,
    properties: { name: f.properties.name, kind: f.properties.kind, osm_id: f.properties.osm_id, name_local: f.properties.name_local },
  })),
});

export function adaptMeta(m: Meta): Meta {
  const ref = m.layers[0];
  return {
    districts: units(m.districts),
    protected_areas: units(m.protected_areas),
    years: m.years,
    sensor: m.sensor,
    layers: LAYERS.map(([id, title, legend_kind, v]) => ({
      id,
      title,
      tiles: `/tiles/${id}/{z}/{x}/{y}.png?v=${v}`,
      tileSize: ref?.tileSize ?? 256,
      minzoom: ref?.minzoom ?? 5,
      maxzoom: ref?.maxzoom ?? 16,
      bounds: ref?.bounds ?? [67.9, 39.5, 71.3, 42.3],
      legend_kind,
      legend: [],
      attribution: 'MOCK DATA: tiles drawn for development, not satellite pictures',
    })),
    priority_rule:
      'Flagged patches last; then priority points (protected area +2, slope ≥ 25° +1, near water +1, year ≥ 2023 +1, area ≥ 1 ha +1, strong rule match +1), then area',
    method_version: 'v3',
    build: { commit: 'mock', built_at: m.build.built_at.slice(0, 10) },
    attribution: m.attribution,
    thresholds: THRESHOLDS,
    terrain: {
      tiles: '/terrain/{z}/{x}/{y}.png',
      encoding: 'terrarium',
      tileSize: 256,
      maxzoom: 15,
      attribution: 'MOCK DATA: procedural terrain for development',
    },
    hires: null,
    offline: false,
  };
}

// ---------------------------------------------------------------- patches

const CAUSE_LABEL: Record<CauseGroup, string> = {
  construction: 'Clearing for construction (presumed)',
  other_human_clearing: 'Tree removal by people, purpose unknown (presumed)',
  natural_degradation: 'Natural degradation (presumed)',
  fire: 'Fire (presumed)',
};

function causeGroup(p: PatchProps): CauseGroup {
  if (p.presumed_cause === 'fire' || p.presumed_cause === 'natural_degradation') return p.presumed_cause;
  return p.cause_detail === 'construction' ? 'construction' : 'other_human_clearing';
}

export function adaptPatches(fc: PatchCollection, meta: Meta): PatchCollection {
  const last = Math.max(...meta.years.loss);
  // generate.ts writes NBR after − before (negative = loss); the server sends before − after (positive = loss)
  const flip = fc.features.filter((f) => (f.properties.d_nbr ?? 0) < 0).length > fc.features.length / 2;
  const props = (p: PatchProps): PatchProps => {
    const flags = [...(p.flags ?? [])];
    if (p.persistence === 'unconfirmed' && p.year === last && !flags.includes('last_summer_only')) flags.push('last_summer_only');
    const group = causeGroup(p);
    const ai = round(clamp(0.04 + 0.7 * Math.abs(p.d_ndvi) + 0.14 * (hash01(p.id, 1) - 0.5), 0.03, 0.46), 3);
    const thr = p.district ? AI_THRESHOLDS[p.district] : undefined;
    return {
      ...p,
      area: Math.max(0.1, round(p.area, 2)), // two decimals; nothing below the 0.1 ha minimum mapping unit
      d_nbr: p.d_nbr === null ? null : round(flip ? -p.d_nbr : p.d_nbr, 3),
      flags,
      cause_group: group,
      cause_label: CAUSE_LABEL[group],
      ai_change: ai,
      ai_tier: thr === undefined ? null : ai >= thr ? 'high' : 'low',
      dw_trees_drop: round(clamp(-0.9 * p.d_ndvi + 0.12 * (hash01(p.id, 2) - 0.5), -0.03, 0.6), 3),
    };
  };
  return {
    type: 'FeatureCollection',
    features: fc.features.map((f) => ({ type: 'Feature', geometry: f.geometry, properties: props(f.properties) })),
  };
}

// ---------------------------------------------------------------- patch card

/** 4πA/P²: 1 for a disc, small for a thin strip. */
function compactness(g: AreaGeom): number {
  let per = 0;
  for (const poly of polygonsOf(g))
    for (const ring of poly) {
      const f = localFrame(ring[0][0], ring[0][1]);
      for (let i = 1; i < ring.length; i++) {
        const [x0, y0] = toLocal(f, ring[i - 1][0], ring[i - 1][1]);
        const [x1, y1] = toLocal(f, ring[i][0], ring[i][1]);
        per += Math.hypot(x1 - x0, y1 - y0);
      }
    }
  return per > 0 ? (4 * Math.PI * geomAreaM2(g)) / (per * per) : 0;
}

type Point = { year: number; ndvi: number };
const clear = (s: readonly SeriesPoint[]): Point[] =>
  s.filter((x): x is SeriesPoint & Point => x.ndvi !== null).map((x) => ({ year: x.year, ndvi: x.ndvi }));

/** Median of the pairwise NDVI slopes per year. */
function senSlope(pts: readonly Point[]): number {
  const k: number[] = [];
  for (let i = 0; i < pts.length; i++)
    for (let j = i + 1; j < pts.length; j++) k.push((pts[j].ndvi - pts[i].ndvi) / (pts[j].year - pts[i].year));
  if (!k.length) return 0;
  k.sort((a, b) => a - b);
  const m = k.length >> 1;
  return k.length % 2 ? k[m] : (k[m - 1] + k[m]) / 2;
}

const f3 = (x: number | null): string => (x === null || !Number.isFinite(x) ? '' : x.toFixed(3));

/** The 8 cause rules of the current server, same wording and order; values formatted as it does. */
function checklist(p: PatchProps, g: AreaGeom, series: readonly SeriesPoint[]): ChecklistItem[] {
  const pts = clear(series);
  let step = 0;
  for (let i = 1; i < pts.length; i++) step = Math.min(step, pts[i].ndvi - pts[i - 1].ndvi);
  const nbr = p.d_nbr ?? NaN;
  const bright = p.d_brightness ?? NaN;
  const c = compactness(g);
  const sen = senSlope(pts);
  return [
    { rule: 'dNBR >= 0.27', passed: nbr >= 0.27, value: f3(p.d_nbr) },
    { rule: 'FIRMS fire within 1 km in the evidence window', passed: p.firms_count > 0, value: String(p.firms_count) },
    { rule: 'dNBR >= 0.44 and darker surface', passed: nbr >= 0.44 && bright < 0, value: f3(p.d_nbr) },
    { rule: 'Sharp one-off NDVI drop', passed: step <= -0.15, value: f3(p.d_ndvi) },
    { rule: 'Brighter surface after the drop', passed: bright > 0, value: f3(p.d_brightness) },
    { rule: 'Compact shape (4πA/P² >= 0.3)', passed: c >= 0.3, value: f3(c) },
    { rule: "Gradual decline (Sen's slope <= -0.02/yr over >= 3 years)", passed: sen <= -0.02, value: f3(sen) },
    { rule: 'Built-up rise (ΔNDBI >= 0.1 or ΔDynamic World built >= 0.2)', passed: (p.d_ndbi ?? NaN) >= 0.1, value: f3(p.d_ndbi) },
  ];
}

/** Card answer: the collection's feature as is, n_obs null (as the server sends), break_year = year, 8 rules. */
export function adaptDetail(raw: PatchDetail, f: PatchFeature): PatchDetail {
  const series: SeriesPoint[] = raw.series.map((s) => ({ year: s.year, ndvi: s.ndvi, nbr: s.nbr, n_obs: null }));
  return { feature: f, series, break_year: f.properties.year, checklist: checklist(f.properties, f.geometry, series) };
}

// ---------------------------------------------------------------- stats

const sumHa = (ps: readonly PatchProps[]) => round(ps.reduce((s, p) => s + p.area, 0), 2);

/** Totals recomputed from the adapted patches (two decimals), plus the funnel fields the server sends. */
export function adaptStats(raw: Stats, fc: PatchCollection, meta: Meta): Stats {
  const ps = fc.features.map((f) => f.properties);
  const inUnit = (u: { unit: string; unit_type: string }) =>
    ps.filter((p) => (u.unit_type === 'district' ? p.district : p.protected_area) === u.unit);
  const r1 = (x: number | null) => (x === null ? null : round(x, 1));
  const unitRows: StatsUnit[] = raw.units.map((u) => {
    const f18 = r1(u.forest_2018_ha);
    return {
      unit: u.unit,
      unit_type: u.unit_type,
      forest_2018_ha: f18,
      forest_2025_ha: r1(u.forest_2025_ha),
      loss_baseline_ha: f18 === null ? null : round(f18 * 0.22, 1),
      loss_v2_candidates_ha: f18 === null ? null : round(f18 * 0.02, 1),
      loss_v3_raster_ha: round(sumHa(inUnit(u)), 1),
      analysed_share: u.analysed_share,
    };
  });
  const districts = unitRows.filter((u) => u.unit_type === 'district');
  const total = (k: 'loss_baseline_ha' | 'loss_v2_candidates_ha') => round(districts.reduce((s, u) => s + (u[k] ?? 0), 0), 1);
  const s = raw.summary;
  const loss = sumHa(ps);
  return {
    summary: s && {
      forest_2018_ha: r1(s.forest_2018_ha),
      forest_2025_ha: r1(s.forest_2025_ha),
      loss_ha: loss,
      loss_baseline_ha: total('loss_baseline_ha'),
      loss_v2_candidates_ha: total('loss_v2_candidates_ha'),
      loss_version: 'v3: forest in 2018, not forest in 2024 and 2025, on tree land, outside cropland and settlements (docs/runs.md)',
      loss_pct_forest_2018: s.forest_2018_ha ? round((loss / s.forest_2018_ha) * 100, 3) : null, // a percent
      patches: ps.length,
      analysed_share: s.analysed_share,
      loss_ha_last_summer_only: sumHa(ps.filter((p) => p.flags?.includes('last_summer_only'))),
      patches_confirmed: ps.filter((p) => p.persistence === 'confirmed').length,
    },
    units: unitRows,
    by_year: meta.years.loss.map((year) => {
      const sel = ps.filter((p) => p.year === year);
      return { year, loss_ha: sumHa(sel), patches: sel.length };
    }),
    by_cause: (['logging', 'fire', 'natural_degradation'] as const).map((cause) => {
      const sel = ps.filter((p) => p.presumed_cause === cause);
      return { cause, loss_ha: sumHa(sel), patches: sel.length };
    }),
    by_unit: unitRows.flatMap((u) =>
      meta.years.loss.map((year) => ({ unit: u.unit, unit_type: u.unit_type, year, loss_ha: sumHa(inUnit(u).filter((p) => p.year === year)) })),
    ),
    thresholds: THRESHOLDS,
  };
}

// ---------------------------------------------------------------- export files (server/app.py export())

export const CSV_FIELDS = [
  'id', 'year', 'area', 'cause_label', 'cause_group', 'presumed_cause', 'cause_detail', 'cause_conf', 'district',
  'protected_area', 'priority_level', 'priority_score', 'priority_reasons', 'year_window', 'year_conf', 'persistence',
  'flags', 'd_ndvi', 'd_nbr', 'firms_count', 'hansen_overlap', 'hansen_year', 'elev_m', 'slope_deg', 'ai_tier',
  'ai_change', 'dw_trees_drop', 'lon', 'lat',
] as const;

const cell = (v: unknown): string => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** CSV as Python's csv module writes it, with the BOM the server adds. */
export function csv(header: readonly string[], rows: readonly (readonly unknown[])[]): string {
  return '﻿' + [header, ...rows].map((r) => r.map(cell).join(',') + '\r\n').join('');
}

type Row = Record<string, unknown>;

export function patchRows(feats: readonly PatchFeature[]): Row[] {
  return feats.map((f) => {
    const [lon, lat] = polygonCentroid(f.geometry);
    return { ...f.properties, flags: (f.properties.flags ?? []).join(','), lon: round(lon, 6), lat: round(lat, 6) };
  });
}

export const patchesCsv = (rows: readonly Row[]) => csv(CSV_FIELDS, rows.map((r) => CSV_FIELDS.map((k) => r[k])));

/** Loss in ha by year and district (the task's summary table). */
export function summaryTable(feats: readonly PatchFeature[]): string {
  const ps = feats.map((f) => f.properties);
  const ds = [...new Set(ps.map((p) => p.district ?? ''))].sort();
  const line = (label: string | number, sel: PatchProps[]) => [label, ...ds.map((d) => sumHa(sel.filter((p) => (p.district ?? '') === d))), sumHa(sel), sel.length];
  const years = [...new Set(ps.map((p) => p.year))].sort((a, b) => a - b);
  return csv(['year', ...ds.map((d) => `${d}_ha`), 'total_ha', 'patches'], [...years.map((y) => line(y, ps.filter((p) => p.year === y))), line('all', ps)]);
}

const xml = (v: unknown) =>
  (v === null || v === undefined ? '' : String(v)).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const siteLine = (p: Row) => `${String(p.year)}, ${String(p.area)} ha, ${String(p.cause_label || p.presumed_cause)}`;

/** The zip `archa serve` streams, minus the shapefile folder (the mock has no shapefile writer). */
export function exportFiles(feats: readonly PatchFeature[], from: number, to: number, label: string, attribution: readonly string[]) {
  const rows = patchRows(feats);
  const kml =
    '<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document>' +
    `<name>Archa sites, ${xml(label)}</name>\n` +
    rows
      .map(
        (p) =>
          `<Placemark><name>${xml(p.id)}</name><description>${xml(siteLine(p))}. Requires a field check.</description><ExtendedData>` +
          ['year', 'area', 'cause_label'].map((k) => `<Data name="${k}"><value>${xml(p[k])}</value></Data>`).join('') +
          `</ExtendedData><Point><coordinates>${String(p.lon)},${String(p.lat)},0</coordinates></Point></Placemark>`,
      )
      .join('\n') +
    '\n</Document></kml>\n';
  const gpx =
    '<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Archa" xmlns="http://www.topografix.com/GPX/1/1">\n' +
    rows.map((p) => `<wpt lat="${String(p.lat)}" lon="${String(p.lon)}"><name>${xml(p.id)}</name><desc>${xml(siteLine(p))}</desc><type>${xml(p.cause_label)}</type></wpt>`).join('\n') +
    '\n</gpx>\n';
  const readme =
    `Archa export\nMOCK DATA: generated for development, not real results.\nPeriod (loss years): ${from}–${to}\nArea: ${label}\nPatches: ${feats.length}\n` +
    'Method version: v3 (forest lost, held two summers)\nEach patch is a presumed physical change from satellite evidence and requires a field check.\n' +
    'loss_sites.kml and loss_sites.gpx hold one point per site (its centroid) for Google Earth and navigation apps.\n' +
    'The mock export has no loss_patches_shp/ folder; `archa serve` adds the shapefile.\n\n' +
    attribution.join('\n') +
    '\n';
  return {
    'loss_patches.geojson': strToU8(JSON.stringify({ type: 'FeatureCollection', features: feats })),
    'loss_patches.csv': strToU8(patchesCsv(rows)),
    'loss_by_year_district.csv': strToU8(summaryTable(feats)),
    'loss_sites.kml': strToU8(kml),
    'loss_sites.gpx': strToU8(gpx),
    'README.txt': strToU8(readme),
  };
}

// ---------------------------------------------------------------- small answers

/** FastAPI's 422 body for a malformed request. */
export const invalid = (type: string, loc: (string | number)[], msg: string, input: unknown) => ({ detail: [{ type, loc, msg, input }] });

/** POST /api/tiles/missing. The mock draws every tile on request, as if all were cached: missing 0, live. */
export function tilesMissing(body: unknown, layers: ReadonlySet<string>): { status: number; body: unknown } {
  if (!body || typeof body !== 'object' || Array.isArray(body))
    return { status: 422, body: invalid('model_attributes_type', ['body'], 'Input should be a valid dictionary or object to extract fields from', body) };
  const b = body as { layer?: unknown; tiles?: unknown };
  if (b.layer === undefined) return { status: 422, body: invalid('missing', ['body', 'layer'], 'Field required', body) };
  if (typeof b.layer !== 'string') return { status: 422, body: invalid('string_type', ['body', 'layer'], 'Input should be a valid string', b.layer) };
  if (b.tiles === undefined) return { status: 422, body: invalid('missing', ['body', 'tiles'], 'Field required', body) };
  if (!Array.isArray(b.tiles)) return { status: 422, body: invalid('list_type', ['body', 'tiles'], 'Input should be a valid list', b.tiles) };
  if (b.layer !== 'terrain' && !layers.has(b.layer)) return { status: 404, body: { detail: 'unknown layer' } };
  const total = b.tiles.slice(0, 400).filter((t) => Array.isArray(t) && t.length === 3 && t.every((v) => Number.isInteger(v))).length;
  return { status: 200, body: { layer: b.layer, total, missing: 0, live: true } };
}
