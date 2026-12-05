// API contract with the FastAPI server (FRONTEND_BRIEF v1.1 §5, server/app.py).
// Patch field names match the server exactly. Change a field only together with vexi1es.
// Fields typed `| null` can arrive as null from the pipeline: the UI shows "not available" for them.
// Relative imports only: web/mock/plugin.ts imports this file under Node.
import type * as GeoJSON from 'geojson';

// ---------------------------------------------------------------- 5.1 Patch

export type Cause = 'logging' | 'fire' | 'natural_degradation';
export type Level = 'High' | 'Medium' | 'Low';
export type Conf = 'high' | 'medium' | 'low';

export type CauseGroup = 'construction' | 'other_human_clearing' | 'fire' | 'natural_degradation';

export interface PatchProps {
  id: string; // "BOS-2023-0007"
  year: number; // 2019–2025: loss became visible between summer year-1 and summer year
  area: number; // hectares (computed in UTM 42N)
  presumed_cause: Cause;
  district: string | null;
  protected_area: string | null;
  dist_road_m: number | null;
  dist_water_m: number | null;
  elev_m: number | null;
  slope_deg: number | null;
  northness: number | null;
  priority_score: number;
  priority_level: Level;
  priority_reasons: string; // ready-made string, shown as is
  year_window: string; // "2022-07..2023-08"
  year_conf: number; // 0–1
  persistence: 'confirmed' | 'unconfirmed';
  month_window: string | null; // usually null (bonus P3)
  cause_detail: 'construction' | null; // UI: "Clearing for construction"
  cause_conf: Conf;
  ndvi_before: number;
  ndvi_after: number | null;
  d_ndvi: number;
  d_nbr: number | null;
  d_ndbi: number | null;
  d_brightness: number | null;
  firms_count: number;
  firms_nearest_date: string | null; // ISO date
  hansen_overlap: number; // 0–1
  hansen_year: number | null;
  n_obs_min: number;
  method_version: string;
  /** Possible false alarms, e.g. "possible_grass_drought". Flagged patches sort last. */
  flags?: string[];
  /** construction | other_human_clearing | fire | natural_degradation (pipeline/archa/causes.py) */
  cause_group?: CauseGroup;
  /** "Clearing for construction (presumed)" and so on: the cause as the UI states it */
  cause_label?: string;
  /** AlphaEarth embedding change 2018→2025 and its pre-registered tier; Dynamic World tree-probability drop */
  ai_change?: number | null;
  ai_tier?: 'high' | 'low' | null;
  dw_trees_drop?: number | null;
  // May arrive later (P2, §3.7); the UI must not break without them:
  lost_type?: number;
  lost_type_share?: number;
  lost_type_p?: number;
  type_2025?: number;
}

export type PatchFeature = GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon, PatchProps>;
export type PatchCollection = GeoJSON.FeatureCollection<GeoJSON.Polygon | GeoJSON.MultiPolygon, PatchProps>;

// ---------------------------------------------------------------- 5.2 Patch card

export interface SeriesPoint {
  year: number; // 2018–2025
  ndvi: number | null; // null = too few clear scenes that summer (a gap in the line)
  nbr: number | null;
  n_obs: number | null;
}

export interface ChecklistItem {
  rule: string; // "dNBR ≥ 0.27"
  passed: boolean;
  value: string; // "0.31"
}

export interface PatchDetail {
  feature: PatchFeature;
  series: SeriesPoint[];
  break_year: number; // always equals feature.properties.year
  checklist: ChecklistItem[];
}

// ---------------------------------------------------------------- 5.3 Meta

export interface LegendItem {
  value: string;
  color: string;
  label: string;
  pattern?: 'hatch';
}

export interface LayerInfo {
  id: string; // 'truecolor_2018' | 'forest_2018' | 'loss_2018_2025' | ...
  title: string;
  tiles: string; // "/tiles/forest_2018/{z}/{x}/{y}.png"
  tileSize: 256 | 512;
  minzoom: number;
  maxzoom: number;
  bounds: [number, number, number, number]; // [W, S, E, N]
  legend_kind: 'categorical' | 'gradient';
  /** Colours and hatching are baked into the tiles; this only describes them. May be empty. */
  legend: LegendItem[];
  attribution: string;
}

export interface UnitProps {
  name: string; // canonical English name: same as PatchProps.district / protected_area, Stats and ExportArea.name
  kind: 'district' | 'protected_area';
  osm_id: string; // "R2120216"
  name_local: string; // name from OSM
}

export type UnitCollection = GeoJSON.FeatureCollection<GeoJSON.Polygon | GeoJSON.MultiPolygon, UnitProps>;

export interface Meta {
  districts: UnitCollection; // OSM boundaries (approximate)
  protected_areas: UnitCollection; // OSM outlines
  years: { base: number; loss: number[] }; // { base: 2018, loss: [2019, ..., 2025] }
  sensor: {
    name: string;
    level: 'L1C' | 'L2A';
    window: string;
    area_crs: string;
    caption: string; // "Sentinel-2 L1C, Jul–Aug 2018 and 2025, areas in EPSG:32642"
  };
  layers: LayerInfo[];
  priority_rule: string; // one line above the Loss sites list
  method_version: string;
  build: { commit: string; built_at: string };
  attribution: string[];
  /** elevation tiles for the 3D view (Terrarium encoding), proxied and cached by the server */
  terrain?: { tiles: string; encoding: 'terrarium' | 'mapbox'; tileSize: number; maxzoom: number; attribution: string } | null;
  /** optional high-resolution picture, only when the server is configured with one (never cached) */
  hires?: { tiles: string; attribution: string; maxzoom: number } | null;
  /** the server never calls Earth Engine: tiles that are not cached stay empty */
  offline?: boolean;
}

// ---------------------------------------------------------------- 5.4 Stats

export interface StatsUnit {
  unit: string;
  unit_type: 'district' | 'protected_area';
  forest_2018_ha: number | null;
  forest_2025_ha: number | null;
  analysed_share: number | null; // 0–1
  /** the funnel: NDVI drop only (baseline), woody land one summer (v2), held two summers (v3 raster) */
  loss_baseline_ha?: number | null;
  loss_v2_candidates_ha?: number | null;
  loss_v3_raster_ha?: number | null;
}

export interface Stats {
  /** null until the pipeline has written stats.json */
  summary: {
    forest_2018_ha: number | null;
    forest_2025_ha: number | null;
    loss_ha: number;
    loss_pct_forest_2018: number | null;
    patches: number;
    analysed_share: number | null; // share of the area with enough clear scenes
    loss_baseline_ha?: number | null;
    loss_v2_candidates_ha?: number | null;
    loss_version?: string;
  } | null;
  units: StatsUnit[];
  by_year: { year: number; loss_ha: number; patches: number }[];
  by_cause: { cause: Cause; loss_ha: number; patches: number }[];
  by_unit: { unit: string; unit_type: 'district' | 'protected_area'; year: number; loss_ha: number }[];
}

// ---------------------------------------------------------------- 5.5 Validation

export interface Metric {
  value: number | null; // 0–1
  lo: number | null;
  hi: number | null;
  /** present for precision, recall, ua, pa and missed_share when measured; never for F1 */
  k?: number;
  n?: number;
  status: 'measured' | 'not_measured' | 'n_too_small' | 'indicative' | 'ai_read' | 'partly_ai_read';
  /** the status by n alone, when `status` says the labels behind it are (partly) AI-read (amendment 19) */
  status_n?: 'measured' | 'n_too_small' | 'indicative';
  /** decided labels behind the number, by source */
  labels?: { person?: number; ai?: number };
}

export interface Validation {
  loss: {
    version: string; // 'baseline' | 'v2' | 'v3' | 'hansen' (older runs: 'improved')
    precision: Metric;
    recall: Metric;
    f1: Metric;
    counts: { correct: number; false_alarms: number; misses: number; uncertain: number };
  }[];
  loss_by_district: { district: string; version: string; precision: Metric; recall: Metric; f1: Metric }[];
  forest_mask: { product: string; ua: Metric; pa: Metric; f1: Metric }[];
  sparse_canopy: { product: string; district?: string; missed_share: Metric }[];
  n_points: number;
  labels_csv: string; // link to the labels CSV
  limitations: string[];
  command: string; // command that reproduces these numbers
  /** who decided the loss labels behind the scores (score.py) */
  label_source?: { person: number; ai: number };
  year_agreement?: Metric;
  cause_agreement?: Metric;
  types?: Record<string, unknown>; // P2 (§3.7): format to agree with vexi1es; no block without it
}

// ---------------------------------------------------------------- 5.6 Export

export type ExportArea =
  | { type: 'district'; name: string }
  | { type: 'protected_area'; name: string }
  | { type: 'polygon'; geometry: GeoJSON.Polygon }
  | { type: 'view'; bbox: [number, number, number, number] }; // [W, S, E, N]

export interface ExportRequest {
  area: ExportArea;
  period: { from: number; to: number }; // loss years, e.g. { from: 2021, to: 2025 }
  causes?: Cause[];
}
// POST /api/export -> 200 application/zip (file name in Content-Disposition) or 422 { detail: string }
