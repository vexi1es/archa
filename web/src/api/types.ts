// API contract with the FastAPI server (FRONTEND_BRIEF §5, SPEC §12.2).
// Patch field names match the server exactly. Change a field only together with vexi1es.
// Relative imports only: web/mock/plugin.ts imports this file under Node.
import type * as GeoJSON from 'geojson';

// ---------------------------------------------------------------- 5.1 Patch

export type Cause = 'logging' | 'fire' | 'natural_degradation';
export type Level = 'High' | 'Medium' | 'Low';
export type Conf = 'high' | 'medium' | 'low';

export interface PatchProps {
  id: string; // "BOS-2023-0007"
  year: number; // 2019–2025: loss became visible between summer year-1 and summer year
  area: number; // hectares (computed in UTM 42N)
  presumed_cause: Cause;
  district: string;
  protected_area: string | null;
  dist_road_m: number;
  dist_water_m: number;
  elev_m: number;
  slope_deg: number;
  northness: number;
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
  ndvi_after: number;
  d_ndvi: number;
  d_nbr: number;
  d_ndbi: number;
  d_brightness: number;
  firms_count: number;
  firms_nearest_date: string | null; // ISO date
  hansen_overlap: number; // 0–1
  hansen_year: number | null;
  n_obs_min: number;
  method_version: string;
  // May arrive later (P2); the UI must not break without them:
  lost_type?: number;
  lost_type_share?: number;
  lost_type_p?: number;
  type_2025?: number;
  flags?: string[]; // pitch-simulation proposal, e.g. "possible_grass_drought"
}

export type PatchFeature = GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon, PatchProps>;
export type PatchCollection = GeoJSON.FeatureCollection<GeoJSON.Polygon | GeoJSON.MultiPolygon, PatchProps>;

// ---------------------------------------------------------------- 5.2 Patch card

export interface SeriesPoint {
  year: number; // 2018–2025
  ndvi: number | null; // null = too few clear scenes that summer
  nbr: number | null;
  n_obs: number;
}

export interface ChecklistItem {
  rule: string; // "dNBR ≥ 0.27"
  passed: boolean;
  value: string; // "0.31"
}

export interface PatchDetail {
  feature: PatchFeature;
  series: SeriesPoint[];
  break_year: number; // highlighted on the chart
  checklist: ChecklistItem[];
}

// ---------------------------------------------------------------- 5.3 Meta

export interface LegendItem {
  value: string;
  color: string;
  label: string;
}

export interface LayerInfo {
  id: string; // 'truecolor_2018' | 'forest_2018' | 'loss_year' | ...
  title: string;
  tiles: string; // "/tiles/loss_year/{z}/{x}/{y}.png"
  legend: LegendItem[];
  attribution: string;
}

export interface Meta {
  districts: GeoJSON.FeatureCollection; // OSM boundaries (approximate)
  protected_areas: GeoJSON.FeatureCollection; // OSM outlines
  years: { base: number; loss: number[] }; // { base: 2018, loss: [2019, ..., 2025] }
  sensor: { name: string; level: 'L1C' | 'L2A'; window: string; area_crs: string };
  layers: LayerInfo[];
  priority_rule: string; // one line above the Loss sites list
  method_version: string;
  build: { commit: string; built_at: string };
  attribution: string[];
}

// ---------------------------------------------------------------- 5.4 Stats

export interface Stats {
  summary: {
    forest_2018_ha: number;
    forest_2025_ha: number;
    loss_ha: number;
    loss_pct_forest_2018: number;
    patches: number;
    analysed_share: number; // share of the area with enough clear scenes
  };
  by_year: { year: number; loss_ha: number; patches: number }[];
  by_cause: { cause: Cause; loss_ha: number; patches: number }[];
  by_unit: { unit: string; unit_type: 'district' | 'protected_area'; year: number; loss_ha: number }[];
}

// ---------------------------------------------------------------- 5.5 Validation

export interface Metric {
  value: number | null;
  lo: number | null;
  hi: number | null;
  k?: number;
  n?: number;
  status: 'measured' | 'not_measured' | 'n_too_small';
}

export interface Validation {
  loss: {
    version: 'baseline' | 'improved' | 'hansen';
    precision: Metric;
    recall: Metric;
    f1: Metric;
    counts: { correct: number; false_alarms: number; misses: number; uncertain: number };
  }[];
  loss_by_district: { district: string; version: string; precision: Metric; recall: Metric; f1: Metric }[];
  forest_mask: { product: string; ua: Metric; pa: Metric; f1: Metric }[];
  sparse_canopy: { product: string; missed_share: Metric }[];
  n_points: number;
  labels_csv: string; // link to the labels CSV
  limitations: string[];
  command: string; // command that reproduces these numbers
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
// POST /api/export -> application/zip
