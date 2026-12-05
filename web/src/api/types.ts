// Contract with the API (SPEC §14.4, FRONTEND_BRIEF §5). Field names match SPEC §12.2.
import type { Feature, FeatureCollection, MultiPolygon, Polygon } from 'geojson'

export type Cause = 'logging' | 'fire' | 'natural_degradation'
export type Level = 'High' | 'Medium' | 'Low'
export type Conf = 'high' | 'medium' | 'low'

export interface PatchProps {
  id: string
  year: number
  area: number
  presumed_cause: Cause
  district: string
  protected_area: string | null
  dist_road_m: number | null
  dist_water_m: number | null
  elev_m: number | null
  slope_deg: number | null
  northness: number | null
  priority_score: number
  priority_level: Level
  priority_reasons: string
  year_window: string
  year_conf: number
  persistence: 'confirmed' | 'unconfirmed'
  month_window: string | null
  cause_detail: 'construction' | null
  cause_conf: Conf
  ndvi_before: number | null
  ndvi_after: number | null
  d_ndvi: number | null
  d_nbr: number | null
  d_ndbi: number | null
  d_brightness: number | null
  firms_count: number
  firms_nearest_date: string | null
  hansen_overlap: number
  hansen_year: number | null
  n_obs_min: number
  method_version: string
  flags?: string[]
}

export type PatchGeometry = Polygon | MultiPolygon
export type PatchFeature = Feature<PatchGeometry, PatchProps>
export type PatchCollection = FeatureCollection<PatchGeometry, PatchProps>

export interface SeriesPoint { year: number; ndvi: number | null; nbr: number | null; n_obs: number | null }
export interface ChecklistItem { rule: string; passed: boolean; value: string }
export interface PatchDetail { feature: PatchFeature; series: SeriesPoint[]; break_year: number; checklist: ChecklistItem[] }

export interface UnitProps { name: string; kind: 'district' | 'protected_area'; osm_id: string; name_local: string }
export interface LegendItem { value: string; color: string; label: string; pattern?: 'hatch' }
export interface LayerInfo {
  id: string
  title: string
  tiles: string
  tileSize: 256 | 512
  minzoom: number
  maxzoom: number
  bounds: [number, number, number, number]
  legend_kind: 'categorical' | 'gradient'
  legend: LegendItem[]
  attribution: string
}
export interface Meta {
  districts: FeatureCollection<PatchGeometry, UnitProps>
  protected_areas: FeatureCollection<PatchGeometry, UnitProps>
  years: { base: number; loss: number[] }
  sensor: { name: string; level: 'L1C' | 'L2A'; window: string; area_crs: string; caption: string }
  layers: LayerInfo[]
  priority_rule: string
  method_version: string
  build: { commit: string; built_at: string }
  attribution: string[]
}

export interface Stats {
  summary: {
    forest_2018_ha: number
    forest_2025_ha: number
    loss_ha: number
    loss_pct_forest_2018: number
    patches: number
    analysed_share: number
    loss_baseline_ha?: number | null
    loss_v2_candidates_ha?: number | null
    loss_version?: string
  } | null
  units: { unit: string; unit_type: 'district' | 'protected_area'; forest_2018_ha: number; forest_2025_ha: number; analysed_share: number }[]
  by_year: { year: number; loss_ha: number; patches: number }[]
  by_cause: { cause: Cause; loss_ha: number; patches: number }[]
  by_unit: { unit: string; unit_type: string; year: number; loss_ha: number }[]
}

export interface Metric { value: number | null; lo: number | null; hi: number | null; k?: number; n?: number; status: 'measured' | 'not_measured' | 'n_too_small' }
export interface Validation {
  loss: { version: string; precision: Metric; recall: Metric; f1: Metric; counts: { correct: number; false_alarms: number; misses: number; uncertain: number } }[]
  loss_by_district: { district: string; version: string; precision: Metric; recall: Metric; f1: Metric }[]
  forest_mask: { product: string; ua: Metric; pa: Metric; f1: Metric }[]
  sparse_canopy: { product: string; missed_share: Metric }[]
  n_points: number
  labels_csv: string
  limitations: string[]
  command: string
  agreement?: { people_kappa_loss: number | null; people_pairs: number; ai_vs_people_kappa_loss: number | null; ai_vs_people_pairs: number; ai_vs_people_raw_agreement: number | null }
}

export type ExportArea =
  | { type: 'district'; name: string }
  | { type: 'protected_area'; name: string }
  | { type: 'polygon'; geometry: Polygon }
  | { type: 'view'; bbox: [number, number, number, number] }

export interface ExportRequest { area: ExportArea; period: { from: number; to: number }; causes?: Cause[] }
