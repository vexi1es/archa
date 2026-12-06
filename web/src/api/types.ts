// API contract with the FastAPI server (FRONTEND_BRIEF v1.1 §5; server/app.py and server/downloads.py).
// Checked against the live server on 6 Dec 2026 (226 patches): field names match it exactly; never rename them,
// never add fields it does not send. Change a field only together with vexi1es.
// `| null`: the server sends null (the pipeline had no value). `?`: older runs or a missing results file omit it.
// Relative imports only: web/mock (plugin.ts, contract.ts) imports this file under Node.
import type * as GeoJSON from 'geojson';

// ---------------------------------------------------------------- 5.1 Patch

export type Cause = 'logging' | 'fire' | 'natural_degradation';
export type Level = 'High' | 'Medium' | 'Low';
export type Conf = 'high' | 'medium' | 'low';

export type CauseGroup = 'construction' | 'other_human_clearing' | 'fire' | 'natural_degradation';

export interface PatchProps {
  id: string; // "BOS-2023-0007", "ZAA-2021-0006"
  year: number; // 2019–2025: loss became visible between summer year-1 and summer year
  area: number; // hectares (computed in UTM 42N), two decimals; the minimum mapping unit is 0.1 ha
  presumed_cause: Cause;
  district: string | null;
  protected_area: string | null; // null: outside every protected area
  dist_road_m: number | null; // metres to the nearest OSM road
  dist_water_m: number | null; // metres to the nearest water
  elev_m: number | null; // metres
  slope_deg: number | null; // degrees
  northness: number | null; // cos(aspect), −1 (south) … 1 (north)
  priority_score: number; // whole points, 0–7
  priority_level: Level;
  priority_reasons: string; // ready-made string, shown as is
  year_window: string; // "2022-07..2023-08"
  year_conf: number; // 0–1
  persistence: 'confirmed' | 'unconfirmed';
  month_window: string | null; // null in every patch today (bonus P3)
  cause_detail: 'construction' | null; // UI: "Clearing for construction"
  cause_conf: Conf;
  ndvi_before: number;
  ndvi_after: number | null;
  /** NDVI after − before: negative = greenness lost */
  d_ndvi: number;
  /** NBR before − after (burn-scar convention): positive = loss; the checklist tests "dNBR >= 0.27" */
  d_nbr: number | null;
  /** NDBI after − before: positive = more built-up surface */
  d_ndbi: number | null;
  /** brightness after − before: positive = brighter, barer ground */
  d_brightness: number | null;
  firms_count: number; // NASA FIRMS hotspots near the patch in the evidence window
  firms_nearest_date: string | null; // ISO date; null when there is none (every patch today)
  hansen_overlap: number; // 0–1, share of the patch area that Hansen GFC also marks as loss
  hansen_year: number | null;
  n_obs_min: number; // fewest clear observations in one summer
  method_version: string; // "0.1.0" (the pipeline's version; meta.method_version names the map, "v3")
  /** Possible false alarms: "possible_grass_drought", "last_summer_only", "agri_settlement_context". Always an
   *  array from the current server (usually empty); older runs omit it. */
  flags?: string[];
  /** construction | other_human_clearing | fire | natural_degradation (pipeline/archa/causes.py) */
  cause_group?: CauseGroup;
  /** "Clearing for construction (presumed)" and so on: the cause as the UI states it */
  cause_label?: string;
  /** AlphaEarth embedding change 2018→2025 (a distance, about 0.03–0.46) and its pre-registered tier: "high" when the
   *  change is above the district's threshold (the thresholds are in /api/ai_evidence tier.thresholds) */
  ai_change?: number | null;
  ai_tier?: 'high' | 'low' | null;
  /** Dynamic World tree probability 2018 − 2025: positive = fewer trees (about −0.03…0.6) */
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
  ndvi: number | null; // null = too few clear scenes that summer (a gap in the line); unrounded floats
  nbr: number | null;
  n_obs: number | null; // the server sends null for every year today
}

export interface ChecklistItem {
  rule: string; // "dNBR >= 0.27" (ASCII >= and <=; the UI shows ≥ ≤)
  passed: boolean;
  value: string; // "0.235", "-0.276" (ASCII minus), "0" for a count
}

export interface PatchDetail {
  feature: PatchFeature; // the same properties as in /api/patches
  series: SeriesPoint[]; // every summer 2018–2025; [] only when the run has no series for the patch
  break_year: number; // always equals feature.properties.year
  checklist: ChecklistItem[]; // the 8 cause rules of the current run; [] when the run has none
}
// GET /api/patches/{id} -> 404 { detail: "no such patch" }

// ---------------------------------------------------------------- 5.3 Meta

export interface LegendItem {
  value: string;
  color: string;
  label: string;
  pattern?: 'hatch';
}

export interface LayerInfo {
  id: string; // truecolor_2018 | truecolor_2025 | forest_2018 | forest_2025 | dndvi_2018_2025 | loss_v3 | loss_improved | loss_2018_2025 | hansen_loss
  title: string;
  tiles: string; // "/tiles/forest_2018/{z}/{x}/{y}.png?v=1": the ?v= query changes when the server's rendering does
  tileSize: 256 | 512;
  minzoom: number;
  maxzoom: number;
  bounds: [number, number, number, number]; // [W, S, E, N]
  legend_kind: 'categorical' | 'gradient';
  /** Colours and hatching are baked into the tiles; this only describes them. Empty from the current server. */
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

/** NDVI thresholds of the run, converted to the sensor level (results/stats.json `thresholds`). */
export interface Thresholds {
  level: string; // "L1C"
  forest_ndvi: number; // 0.3845: the task's 0.45 converted to L1C
  loss_dndvi: number; // −0.122: the task's −0.15 converted to L1C
  fit?: { a: number; b: number };
}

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
  method_version: string; // "v3"
  build: { commit: string; built_at: string }; // commit "unknown" outside a git checkout; built_at an ISO date
  attribution: string[];
  /** null until the pipeline has written stats.json */
  thresholds?: Thresholds | null;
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
    /** a PERCENT of the 2018 forest, not a fraction: 0.077 means 0.077 % */
    loss_pct_forest_2018: number | null;
    patches: number;
    analysed_share: number | null; // 0–1, share of the area with enough clear scenes
    loss_baseline_ha?: number | null;
    loss_v2_candidates_ha?: number | null;
    loss_version?: string; // a sentence: "v3: forest in 2018, not forest in 2024 and 2025, …"
    /** area and count of the patches seen in the last summer only (persistence "unconfirmed") / held two summers */
    loss_ha_last_summer_only?: number | null;
    patches_confirmed?: number | null;
  } | null;
  units: StatsUnit[];
  by_year: { year: number; loss_ha: number; patches: number }[];
  by_cause: { cause: Cause; loss_ha: number; patches: number }[];
  by_unit: { unit: string; unit_type: 'district' | 'protected_area'; year: number; loss_ha: number }[];
  thresholds?: Thresholds | null;
}

// ---------------------------------------------------------------- 5.5 Validation

export interface Metric {
  value: number | null; // 0–1
  lo: number | null;
  hi: number | null;
  /** present for precision, recall, ua, pa and missed_share when measured; F1 has n only */
  k?: number;
  n?: number;
  /** "ai_read" / "partly_ai_read": the decided labels behind it are (partly) AI-read, never a result (amendment 19) */
  status: 'measured' | 'not_measured' | 'n_too_small' | 'indicative' | 'ai_read' | 'partly_ai_read';
  /** the status by n alone, when `status` says the labels behind it are (partly) AI-read (amendment 19) */
  status_n?: 'measured' | 'n_too_small' | 'indicative';
  /** precision if every unclear point is no loss / is loss */
  worst?: number | null;
  best?: number | null;
  /** decided labels behind the number, by source */
  labels?: { person?: number; ai?: number };
  /** precision: who called the unclear points inside the map (worst / best use them) */
  unclear_labels?: { person?: number; ai?: number };
  /** strata of the frame with no decided point */
  unchecked?: string[];
  /** v3 precision only: the same number outside the tuning zone, the frame Hansen is scored on (amendment 18) */
  outside_box?: Metric;
  /** recall: the 95 % lower limit that allows for loss the sample did not see; loss points the map missed */
  floor?: number | null;
  misses?: number;
}

/** Precision inside one AlphaEarth tier (validation.v3_precision_by_ai_tier). */
export type TierMetric = Metric & {
  uncertain?: number;
  pixels?: number; // 10 m pixels of the map in the tier: ha = pixels / 100
  cells?: { cell: string; pixels: number; yes: number; no: number; unclear: number }[];
  line?: string;
};

export interface LossCounts {
  correct: number;
  false_alarms: number;
  misses: number;
  uncertain: number;
  correct_negatives?: number;
  uncertain_outside?: number;
  /** plain shares of the checked points (not area-weighted) */
  sample?: { precision: number | null; recall: number | null; f1: number | null };
}

export interface Validation {
  loss: {
    version: string; // 'baseline' | 'v2' | 'v3' | 'hansen' (the server's empty default: 'improved')
    precision: Metric;
    recall: Metric;
    f1: Metric;
    counts: LossCounts;
  }[];
  loss_by_district: { district: string; version: string; precision: Metric; recall: Metric; f1: Metric; counts?: LossCounts }[];
  forest_mask: { product: string; ua: Metric; pa: Metric; f1: Metric; counts?: LossCounts }[];
  sparse_canopy: { product: string; district?: string; missed_share: Metric }[];
  n_points: number;
  /** a repository path of the label files ("labels/labels_*.csv"), not a URL: link /api/downloads/labels_zip */
  labels_csv: string;
  limitations: string[];
  command: string; // command that reproduces these numbers
  /** who decided the loss labels behind the scores (score.py) */
  label_source?: { person: number; ai: number };
  year_agreement?: Metric | null;
  cause_agreement?: Metric | null;
  s7_labelled_by_people?: { k: number; n: number } | null;
  n_loss_uncertain?: number;
  n_types_points?: number | null;
  /** pairs of labels of one point by different labellers; `note` is a sentence */
  agreement?: Record<string, { kappa: number | null; raw: number | null; n: number } | string> | null;
  v3_precision_by_ai_tier?: { rule?: string; person_labels?: number; high?: TierMetric; low?: TierMetric } | null;
  /** stratum sizes in 10 m pixels */
  sizes?: Record<string, number>;
  map_values_sha256?: string;
  sparse_canopy_by_cover?: unknown[];
  types?: Record<string, unknown>; // P2 (§3.7): format to agree with vexi1es; no block without it
}

// ---------------------------------------------------------------- Validation, About and Data screens (server/downloads.py)

/** /api/headline: results/headline.json; {} when the file is missing. `value` may be a number, a string, an object
 *  or null ("pending"); `text` is ready to show. */
export interface HeadlineItem {
  value: unknown;
  text: string;
  source?: string;
}
export type Headline = Record<string, HeadlineItem | undefined>;

/** /api/tour/state (team server, 6 Dec): what the tour's variants depend on. `human`: people's labels are in and
 *  headline.human_v3_points has k and n; `false_alarm`: the largest site holding a point a person labelled "no";
 *  `values`: every set headline text as "headline.<key>", plus human.k/n/ci, human.tier_high_k/n,
 *  human.tier_other_k/n, alerts.n_new and alerts.n_new_word. 404 on older servers: the tour reads the validation. */
export interface TourState {
  human: boolean;
  false_alarm: string | null;
  values: Record<string, string>;
}

export interface Stamp {
  day: string; // "5 Dec"
  time: string; // "22:28"
}

export interface ZoneRow {
  zone: string;
  yes: number;
  no: number;
  unclear: number;
  unlabelled: number;
  points: number;
  k: number;
  n: number;
  value: number | null;
  lo: number | null;
  hi: number | null;
  sites_checked: number;
  sites_confirmed: number;
}

/** /api/validation/people: empty parts (pins [], zones [], five/sites null) while no label inside the map exists. */
export interface People {
  /** parsed from headline.validation_state.text; null once that line no longer announces a schedule */
  schedule: { day: string; start: string; end: string; in_map: number; controls: number; text: string } | null;
  committed: { rules?: Stamp; ai_tier?: Stamp };
  state: 'pending' | 'human';
  pins: { id: string; zone: string; patch: string; person: 'yes' | 'no' | 'unclear' | null }[];
  zones: ZoneRow[];
  five: { yes: number; no: number; unclear: number; unlabelled: number; yes_once?: number; yes_twice?: number } | null;
  sites: { confirmed: number; checked: number } | null;
  /** rows of results/hansen_comparison.csv: every value is a string ("0.122283", "17/201", "" for none) */
  hansen: Record<string, string>[] | null;
}

/** /api/ai_evidence. Every field inside `tier` and `dynamic_world` is copied from a results file with .get(), so any
 *  of them can be null; pagesApi normalises a block without its numbers to null. */
export interface AiEvidence {
  tier: {
    high: { patches: number; area_ha: number; by_district?: Record<string, number> } | null;
    all: { n: number; area_ha: number } | null;
    computed: string | null;
    thresholds: Record<string, number | null>;
    dataset: string | null;
    licence: string | null;
    citation: string | null;
  } | null;
  dynamic_world: {
    dataset: string;
    licence: string;
    threshold: number;
    patches: number;
    area_ha: number;
    drop: { patches: number; area_ha: number };
    drop_by_district: Record<string, { patches: number; area_ha: number; of: number }>;
  } | null;
  committed: { rules?: Stamp; ai_tier?: Stamp };
}

/** One deliverable of /api/downloads. Files that do not exist in the run are not listed. */
export interface DownloadItem {
  id: string; // "patches_geojson", or "<id>-<file stem>" when a pattern matches several files
  group: string; // "Rasters" | "Loss patches" | "Tables" | "Validation" | "Reports"
  title: string;
  format: string; // file suffix in capitals: "TIF", "GEOJSON", "CSV", "JSON", "MD", "ZIP", "GPKG", "IPYNB"
  bytes: number;
  approx: boolean; // true for a zip made on request: the sum of the files inside, not the zip size
  licence: string;
  note: string;
  name: string; // file name the browser saves
  url: string; // "/api/downloads/<id>"; add ?inline=1 to open an .md, .csv or .json as text in the tab
  path: string; // repository path
}
export interface Downloads {
  items: DownloadItem[];
  licence_note: string;
}

// ---------------------------------------------------------------- Map extras

/** GET /api/health */
export interface Health {
  ok: boolean;
  earth_engine?: 'off' | 'not_tried' | 'ok' | 'down' | string;
  cached_tiles?: number;
}

/** GET /api/places: OSM place names inside the districts; an empty collection when the snapshot is missing. */
export interface PlaceProps {
  name: string;
  kind: 'town' | 'village' | 'peak' | 'reservoir';
  ele?: number; // metres, peaks only (not all of them)
}
export type PlaceCollection = GeoJSON.FeatureCollection<GeoJSON.Point, PlaceProps> & {
  name?: string;
  attribution?: string;
  osm_base?: string;
  note?: string;
};

/** GET /api/validation-points: every row of results/validation_points.csv; all values are strings (CSV). */
export interface ValidationPointProps {
  id: string | null;
  point_id: string;
  district?: string;
  design_stratum?: string;
  cell?: string;
  baseline?: string; // "1" | "0": the map version marks loss here
  v2?: string;
  v3?: string;
  hansen_loss?: string;
  label_loss?: string; // "yes" | "no" | "unclear" | ""
  label_source?: string; // "person" | "ai"
  labeler?: string;
  v3_category?: string;
  [extra: string]: string | null | undefined;
}
export type ValidationPointCollection = GeoJSON.FeatureCollection<GeoJSON.Point, ValidationPointProps>;

/** GET /api/alerts/latest: results/alerts/latest.json (schema "archa-alerts/1"), or 204 No Content before the
 *  alerts check has run. Only the parts the map reads are typed; the file has more. */
export interface AlertsLatest {
  schema?: string;
  generated_at?: string; // when the check ran (ISO datetime)
  mode?: string; // "replay": an archived acquisition replayed, not a live feed
  disclaimer?: string;
  acquisitions?: {
    district: string;
    date: string; // the Sentinel-2 acquisition checked (ISO date)
    status?: string; // "assessed"
    n_new?: number; // candidates to look at
    new_area_ha?: number;
    candidates?: { id: string; area_ha: number; lon: number; lat: number; status?: string; stage?: string }[];
  }[];
  [extra: string]: unknown;
}

/** POST /api/tiles/missing: how many of these tiles are not on the server's disk, and whether it can still fetch
 *  them. 404 { detail: "unknown layer" }; 422 for a malformed body. */
export interface TilesMissingRequest {
  layer: string; // a meta layer id, or "terrain"
  tiles: [number, number, number][]; // [z, x, y]; the server reads the first 400
}
export interface TilesMissing {
  layer: string;
  total: number;
  missing: number;
  live: boolean;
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
  /** an empty list means every cause to the server, so never send [] (the UI blocks export without a cause) */
  causes?: Cause[];
}
// POST /api/export -> 200 application/zip, streamed without Content-Length, file name in Content-Disposition
// ("archa_<area name or type>_<from>-<to>.zip"); 422 { detail: string } for an unknown area or no patches, or
// { detail: [{ msg, loc, ... }] } for a malformed body.
