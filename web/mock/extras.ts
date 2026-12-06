// DEV ONLY · MOCK DATA. The answers web/mock/data has no file for: /api/validation, /api/validation/people,
// /api/headline, /api/ai_evidence, /api/downloads, /api/places, /api/validation-points, /api/alerts/latest and
// /api/tour/state. Shapes copied from the live server and the team's results of 6 Dec 2026 (scorer amendments
// 18–20: ai_read / partly_ai_read with status_n, unclear_labels, outside_box; recall and F1 not measured).
// Two states, switched per request by plugin.ts:
//   pending  what the server answers today: AI-read labels only, the people's blind batch still scheduled;
//   human    people's labels in: person labels per point, k/n with Wilson intervals, pins, zones, tallies.
// Every value is synthetic or derived from the mock patches. Node-safe like shared.ts.
import type {
  AiEvidence,
  AlertsLatest,
  Headline,
  LossCounts,
  Meta,
  Metric,
  PatchCollection,
  PatchFeature,
  People,
  PlaceCollection,
  Stats,
  TierMetric,
  TourState,
  Validation,
  ValidationPointCollection,
  ValidationPointProps,
  ZoneRow,
} from '../src/api/types.ts';
import { polygonCentroid } from '../src/lib/geo.ts';
import { CAUSE_ORDER, selectPatches } from '../src/lib/select.ts';
import { AI_THRESHOLDS, THRESHOLDS, csv, hash01, patchRows, patchesCsv, summaryTable } from './contract.ts';
import { Rng, geomBBox, pointInGeom, round, type AreaGeom } from './shared.ts';

export type LabelState = 'pending' | 'human';
const DAY = '6 Dec';
const SLOT = '07:00–08:30';
const sum = (xs: readonly number[]) => xs.reduce((s, x) => s + x, 0);

// ---------------------------------------------------------------- points (results/validation_points.csv)

interface Pt {
  props: ValidationPointProps;
  lonlat: [number, number];
  patch: PatchFeature | null;
  /** what the AI labeller and the people say: yes, no, unclear, or '' (people: not labelled yet) */
  ai: string;
  person: string;
}

/** Random point inside one of the districts. */
function inside(rng: Rng, aoi: readonly { name: string; g: AreaGeom }[]): [number, number, string] {
  for (;;) {
    const a = rng.pick(aoi);
    const [w, s, e, n] = geomBBox(a.g);
    const lon = rng.range(w, e);
    const lat = rng.range(s, n);
    if (pointInGeom(lon, lat, a.g)) return [round(lon, 6), round(lat, 6), a.name];
  }
}

/** 60 points inside the map (stratum 7, at the mock patches) and 20 controls outside it (stratum 6). */
function buildPoints(fc: PatchCollection, meta: Meta): Pt[] {
  const rng = new Rng(7001);
  const aoi = meta.districts.features.map((f) => ({ name: f.properties.name, g: f.geometry as AreaGeom }));
  const pts: Pt[] = [];
  const pick3 = (r: number, yes: number, no: number) => (r < yes ? 'yes' : r < yes + no ? 'no' : 'unclear');
  for (let i = 0; i < 60; i++) {
    const f = fc.features[i % fc.features.length];
    const [lon, lat] = polygonCentroid(f.geometry);
    const jitter = i < fc.features.length ? 0 : 0.0004;
    const ai = pick3(rng.next(), 0.42, 0.4);
    // two points people leave unlabelled; the AI read them "unclear", so the human state's precision stays people's
    // alone (status "measured", not "partly_ai_read") while the pins still show "not labelled"
    const open = i % 29 === 28;
    pts.push({
      props: { id: null, point_id: '', district: f.properties.district ?? '', design_stratum: '7', cell: 'S1 v3', baseline: '1', v2: '1', v3: '1' },
      lonlat: [round(lon + rng.range(-jitter, jitter), 6), round(lat + rng.range(-jitter, jitter), 6)],
      patch: f,
      ai: open ? 'unclear' : ai,
      person: open ? '' : pick3(rng.next(), 0.66, 0.25),
    });
  }
  for (let i = 0; i < 20; i++) {
    const [lon, lat, district] = inside(rng, aoi);
    const v2 = i % 3 === 0 ? '0' : '1';
    pts.push({
      props: { id: null, point_id: '', district, design_stratum: '6', cell: v2 === '1' ? 'S1 v2 only' : 'S1 rest', baseline: '1', v2, v3: '0' },
      lonlat: [lon, lat],
      patch: null,
      ai: pick3(rng.next(), 0.05, 0.75),
      person: pick3(rng.next(), 0.1, 0.8),
    });
  }
  pts.forEach((p, i) => {
    const id = `MP-${String(i + 1).padStart(2, '0')}`;
    p.props.point_id = id;
    p.props.hansen_loss = p.patch && (p.patch.properties.hansen_overlap ?? 0) > 0.3 ? '1' : '0';
    p.props.id = id;
  });
  return pts;
}

/** The label that counts in a state: a person's once people have labelled, else the AI labeller's. */
const label = (p: Pt, s: LabelState) => (s === 'human' && p.person ? p.person : p.ai);
const source = (p: Pt, s: LabelState) => (s === 'human' && p.person ? 'person' : 'ai');

function category(p: Pt, s: LabelState): string {
  const l = label(p, s);
  if (p.props.v3 === '1') return l === 'yes' ? 'correct' : l === 'no' ? 'false alarm' : 'unclear';
  if (p.props.v2 === '1') return l === 'yes' ? 'miss' : l === 'no' ? 'correct negative' : 'unclear';
  return 'not scored';
}

export function pointsAnswer(pts: readonly Pt[], s: LabelState): ValidationPointCollection {
  return {
    type: 'FeatureCollection',
    features: pts.map((p) => ({
      type: 'Feature',
      properties: {
        point_id: p.props.point_id,
        district: p.props.district,
        design_stratum: p.props.design_stratum,
        cell: p.props.cell,
        baseline: p.props.baseline,
        v2: p.props.v2,
        v3: p.props.v3,
        hansen_loss: p.props.hansen_loss,
        label_loss: label(p, s),
        label_source: source(p, s),
        labeler: source(p, s) === 'person' ? `person_${'abc'[Number(p.props.point_id?.slice(3)) % 3]}` : 'mock_ai',
        v3_category: category(p, s),
        id: p.props.point_id,
      },
      geometry: { type: 'Point', coordinates: p.lonlat },
    })),
  };
}

// ---------------------------------------------------------------- validation (results/validation.json)

/** Wilson score interval, 95 %, as server/downloads.py computes it. */
function wilson(k: number, n: number): [number | null, number | null] {
  if (!n) return [null, null];
  const z = 1.96;
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [round(Math.max(0, c - h), 4), round(Math.min(1, c + h), 4)];
}

const NONE = (): Metric => ({ value: null, lo: null, hi: null, status: 'not_measured', k: 0, n: 0 });

function share(k: number, n: number, status: Metric['status']): Metric {
  if (!n) return NONE();
  const [lo, hi] = wilson(k, n);
  return { value: round(k / n, 4), lo, hi, status, k, n };
}

const f1of = (a: number | null, b: number | null) => (a === null || b === null || a + b === 0 ? null : round((2 * a * b) / (a + b), 4));

type Sources = { person?: number; ai?: number };
/** Who gave the labels of these points, as score.py counts them (person / ai). */
function sources(xs: readonly Pt[], s: LabelState): Sources {
  const c: Sources = {};
  for (const p of xs) c[source(p, s)] = (c[source(p, s)] ?? 0) + 1;
  return c;
}

/** score.py mark_ai (amendment 19): a number with an AI-read label behind it is an experiment, never a result.
 *  status becomes ai_read / partly_ai_read; status_n keeps the status by n. not_measured stays. */
function markAi<M extends Metric>(m: M): M {
  const src = m.labels ?? {};
  if (!src.ai || m.value === null || m.status === 'not_measured') return m;
  return { ...m, status: src.person ? 'partly_ai_read' : 'ai_read', status_n: m.status as Metric['status_n'] };
}

const byN = (n: number): Metric['status'] => (n >= 30 ? 'measured' : 'n_too_small');
/** The mock's tuning zone: about a fifth of the in-map points, picked by a hash of their site (amendment 18). */
const inBox = (p: Pt) => p.patch !== null && hash01(p.patch.properties.id, 18) < 0.2;

/** One row of validation.loss for a map version, from the points that count in this state (amendments 18–20). */
function lossRow(version: 'baseline' | 'v2' | 'v3' | 'hansen', pts: readonly Pt[], s: LabelState, unchecked: string[] | null, box = false) {
  const inMap = (p: Pt) => (version === 'hansen' ? p.props.hansen_loss : p.props[version]) === '1';
  const lab = (p: Pt) => label(p, s);
  const decided = (p: Pt) => lab(p) === 'yes' || lab(p) === 'no';
  const n = (test: (p: Pt) => boolean) => pts.filter(test).length;
  const tp = n((p) => inMap(p) && lab(p) === 'yes');
  const fp = n((p) => inMap(p) && lab(p) === 'no');
  const fn = n((p) => !inMap(p) && lab(p) === 'yes');
  const tn = n((p) => !inMap(p) && lab(p) === 'no');
  const unc = n((p) => inMap(p) && lab(p) === 'unclear');
  const out = n((p) => !inMap(p) && lab(p) === 'unclear');
  /** precision over some points: worst / best fill the unclear ones, labels say who decided, then mark_ai */
  const precision = (xs: readonly Pt[], extra: Partial<Metric>): Metric => {
    const k = xs.filter((p) => inMap(p) && lab(p) === 'yes').length;
    const m = k + xs.filter((p) => inMap(p) && lab(p) === 'no').length;
    const u = xs.filter((p) => inMap(p) && lab(p) === 'unclear');
    if (!m) return { ...NONE(), ...extra };
    return markAi({
      ...share(k, m, byN(m)),
      ...(u.length ? { unclear_labels: sources(u, s) } : {}),
      worst: round(k / (m + u.length), 4),
      best: round((k + u.length) / (m + u.length), 4),
      labels: sources(xs.filter((p) => inMap(p) && decided(p)), s),
      ...extra,
    });
  };
  const p = precision(pts, {
    ...(unchecked ? { unchecked } : {}),
    ...(box && version === 'v3' ? { outside_box: precision(pts.filter((x) => !inBox(x)), {}) } : {}),
  });
  // recall and F1 use every decided point of the frame; "not_measured" unless at least 10 loss points were found
  // outside the map and the floor is at least half the estimate (amendments 1 and 20)
  const all = sources(pts.filter(decided), s);
  const r = share(tp, tp + fn, byN(tp + fn));
  const floor = r.lo === null ? null : round(Math.max(0, r.lo - 0.25), 4);
  const unmeasured = r.value === null || fn < 10 || floor === null || floor < 0.5 * r.value;
  const counts: LossCounts = {
    correct: tp,
    false_alarms: fp,
    misses: fn,
    correct_negatives: tn,
    uncertain: unc,
    uncertain_outside: out,
    sample: { precision: tp + fp ? round(tp / (tp + fp), 4) : null, recall: tp + fn ? round(tp / (tp + fn), 4) : null, f1: tp + fp + tp + fn ? round((2 * tp) / (tp + fp + tp + fn), 4) : null },
  };
  return {
    version,
    precision: p,
    recall: markAi({ ...r, status: unmeasured ? 'not_measured' : r.status, labels: all, floor, misses: fn }),
    f1: markAi({ value: f1of(p.value, r.value), lo: f1of(p.lo, r.lo), hi: f1of(p.hi, r.hi), status: unmeasured ? 'not_measured' : byN(tp + fn), n: tp + fn, labels: all }),
    counts,
  };
}

const MASKS = ['Stage A (NDVI ≥ 0.45)', 'Hansen tree cover ≥ 10 %', 'Hansen tree cover ≥ 30 %', 'WorldCover 2020 trees', 'Dynamic World 2018 trees > 0.3'];
const VERSIONS = ['baseline', 'v2', 'v3', 'hansen'] as const;

function tier(t: 'high' | 'low', pts: readonly Pt[], fc: PatchCollection, s: LabelState): TierMetric {
  const feats = fc.features.filter((f) => f.properties.ai_tier === t);
  const cells = Object.keys(AI_THRESHOLDS)
    .map((d) => ({ cell: d, pixels: Math.round(sum(feats.filter((f) => f.properties.district === d).map((f) => f.properties.area)) * 100), yes: 0, no: 0, unclear: 0 }))
    .filter((c) => c.pixels > 0);
  const mine = pts.filter((p) => p.patch?.properties.ai_tier === t && source(p, s) === 'person');
  for (const p of mine) {
    const c = cells.find((x) => x.cell === p.props.district);
    if (c && (p.person === 'yes' || p.person === 'no' || p.person === 'unclear')) c[p.person] += 1;
  }
  const k = sum(cells.map((c) => c.yes));
  const n = k + sum(cells.map((c) => c.no));
  const m: Metric = n ? share(k, n, n >= 30 ? 'measured' : 'n_too_small') : NONE();
  return {
    ...m,
    uncertain: sum(cells.map((c) => c.unclear)),
    pixels: sum(cells.map((c) => c.pixels)),
    cells,
    line: n ? `AI evidence tier ${t}: ${k} of ${n} decided points are loss (human labels)` : `AI evidence tier ${t}: not measured yet (0 human labels)`,
  };
}

function buildValidation(pts: readonly Pt[], fc: PatchCollection, stats: Stats, s: LabelState): Validation {
  const ds = Object.keys(AI_THRESHOLDS);
  const decided = pts.filter((p) => label(p, s) === 'yes' || label(p, s) === 'no');
  const person = decided.filter((p) => source(p, s) === 'person').length;
  const inMap = pts.filter((p) => p.props.v3 === '1');
  const yesIn = inMap.filter((p) => label(p, s) === 'yes');
  const yes = yesIn.length;
  const strata: Record<string, number> = {};
  for (const d of ds) {
    const forest = (stats.units.find((u) => u.unit === d)?.forest_2018_ha ?? 0) * 100;
    const v3px = Math.round(sum(fc.features.filter((f) => f.properties.district === d).map((f) => f.properties.area)) * 100);
    Object.assign(strata, {
      [`${d} S1 rest`]: Math.round(forest * 0.12),
      [`${d} S1 v2 only`]: Math.round(forest * 0.01),
      [`${d} S1 v3`]: v3px,
      [`${d} S2`]: Math.round(forest * 0.0002),
      [`${d} S3`]: Math.round(forest * 0.3),
      [`${d} S4`]: Math.round(forest * 0.25),
      [`${d} S5`]: Math.round(forest * 0.33),
    });
  }
  const sorted = Object.fromEntries(Object.entries(strata).sort(([a], [b]) => a.localeCompare(b)));
  const unlabelled = inMap.filter((p) => !p.person).length;
  const ids = (xs: readonly Pt[]) => `${xs[0]?.props.point_id ?? ''}…${xs[xs.length - 1]?.props.point_id ?? ''}`;
  return {
    loss: VERSIONS.map((v) => lossRow(v, pts, s, v === 'v3' ? null : [`${ds[0]} S1 rest`], true)),
    loss_by_district: ds.flatMap((d) =>
      VERSIONS.map((v) => ({ district: d, ...lossRow(v, pts.filter((p) => p.props.district === d), s, v === 'baseline' ? [`${d} S1 rest`] : null) })),
    ),
    forest_mask: MASKS.map((product) => ({
      product,
      ua: NONE(),
      pa: NONE(),
      f1: { value: null, lo: null, hi: null, status: 'not_measured', n: 0 },
      counts: { correct: 0, false_alarms: 0, misses: 0, correct_negatives: 0, sample: { precision: null, recall: null, f1: null }, uncertain: 0 },
    })),
    sparse_canopy: MASKS.flatMap((product) => [...ds.slice().reverse(), 'both'].map((district) => ({ product, district, missed_share: NONE() }))),
    sparse_canopy_by_cover: [],
    year_agreement: s === 'human' && yes ? markAi({ ...share(Math.round(yes * 0.8), yes, 'indicative'), labels: sources(yesIn, s) }) : NONE(),
    cause_agreement: yes ? markAi({ ...share(Math.round(yes * 0.6), yes, 'indicative'), labels: sources(yesIn, s) }) : NONE(),
    label_source: { person, ai: decided.length - person },
    s7_labelled_by_people: { k: s === 'human' ? inMap.length - unlabelled : 0, n: inMap.length },
    agreement: {
      people_loss: s === 'human' ? { kappa: 0.71, raw: 0.88, n: 24 } : { kappa: null, raw: null, n: 0 },
      people_forest_2018: { kappa: null, raw: null, n: 0 },
      ai_vs_people_loss: { kappa: 0.21, raw: 0.6, n: 20 },
      ai_vs_people_forest_2018: { kappa: 0.68, raw: 0.85, n: 20 },
      note: 'Pairs of labels of the same point by different labellers; the calibration points (CAL-*) are included.',
    },
    n_points: decided.length,
    n_loss_uncertain: pts.filter((p) => label(p, s) === 'unclear').length,
    n_types_points: 0,
    labels_csv: 'labels/labels_*.csv',
    map_values_sha256: [1, 2].map((k) => Math.floor(hash01(fc.features.map((f) => f.properties.id).join(), k) * 2 ** 32).toString(16).padStart(8, '0')).join(''),
    limitations: [
      'MOCK DATA: every score here comes from synthetic labels of the mock points, for development only.',
      s === 'human'
        ? `No person label yet for ${unlabelled} points inside the map; they keep the AI labeller's reading.`
        : `No person label yet for ${inMap.length} points inside the map (${ids(inMap)}): the blind batch is scheduled for ${DAY} ${SLOT}.`,
      'Recall and F1 are area-weighted estimates over the validation frame. counts.sample holds the plain shares of the checked points.',
      `${decided.length - person} of ${decided.length} decided labels come from the blind AI labeller; its agreement with people is reported under agreement.`,
    ],
    command: 'npm run mock:generate (MOCK DATA)',
    sizes: sorted,
    v3_precision_by_ai_tier: {
      rule: 'Tiers fixed before any human label inside the map was read (MOCK DATA)',
      person_labels: inMap.filter((p) => source(p, s) === 'person').length,
      high: tier('high', pts, fc, s),
      low: tier('low', pts, fc, s),
    },
  };
}

// ---------------------------------------------------------------- people (GET /api/validation/people)

const COMMITTED = { rules: { day: '5 Dec', time: '22:28' }, ai_tier: { day: '5 Dec', time: '22:49' } };
const py = (x: number) => (Number.isInteger(x) ? x.toFixed(1) : String(x)); // Python's str() of a float

function hansenRows(fc: PatchCollection, stats: Stats): Record<string, string>[] {
  const rows: Record<string, string>[] = [];
  for (const d of [...Object.keys(AI_THRESHOLDS), 'Both'])
    for (const years of ['2019–2024', '2019–2025'])
      for (const tc of ['10', '30'])
        for (const map of ['v3', 'baseline']) {
          const feats = fc.features.filter((f) => d === 'Both' || f.properties.district === d);
          const ours = map === 'v3' ? round(sum(feats.map((f) => f.properties.area)), 2) : round(sum(stats.units.filter((u) => u.unit_type === 'district' && (d === 'Both' || u.unit === d)).map((u) => u.loss_baseline_ha ?? 0)), 2);
          const overlap = round(sum(feats.map((f) => f.properties.area * (f.properties.hansen_overlap ?? 0))) * (tc === '10' ? 1 : 0.8), 2);
          const hansen = round(overlap * 1.7 + (years.endsWith('2025') ? 1.2 : 0), 2);
          const hit = feats.filter((f) => (f.properties.hansen_overlap ?? 0) > 0).length;
          const v3 = map === 'v3';
          rows.push({
            district: d,
            hansen_years: years,
            hansen_treecover2000_min: tc,
            hansen_loss_ha: py(hansen),
            our_map: map,
            our_loss_ha: py(ours),
            overlap_ha: py(overlap),
            overlap_share_of_ours: py(ours ? round(overlap / ours, 6) : 0),
            overlap_share_of_hansen: py(hansen ? round(overlap / hansen, 6) : 0),
            ours_within_30m_of_hansen_share: py(ours ? round(Math.min(1, (overlap * 1.4) / ours), 6) : 0),
            year_pixels: v3 ? String(Math.round(overlap * 100)) : '',
            year_exact_share: v3 && overlap ? '0.8' : '',
            year_ours_or_one_earlier_share: v3 && overlap ? '0.95' : '',
            year_within_1_share: v3 && overlap ? '1.0' : '',
            v3_patches_with_hansen_pixel: v3 ? `${hit}/${feats.length}` : '',
            v3_patches_within_30m: v3 ? `${Math.min(feats.length, hit + 1)}/${feats.length}` : '',
          });
        }
  return rows;
}

function buildPeople(pts: readonly Pt[], hansen: Record<string, string>[], s: LabelState, inMapCount: number, controls: number): People {
  const pending: People = {
    schedule: { day: DAY, start: '07:00', end: '08:30', in_map: inMapCount, controls, text: scheduleText(inMapCount, controls) },
    committed: COMMITTED,
    state: 'pending',
    pins: [],
    zones: [],
    five: null,
    sites: null,
    hansen,
  };
  if (s === 'pending') return pending;
  // server/downloads.py people(): rows of results/product_points.csv (the points inside the map)
  const pp = pts.filter((p) => p.props.v3 === '1');
  const zones = new Map<string, Pt[]>();
  for (const p of pp) zones.set(p.props.district ?? 'map', [...(zones.get(p.props.district ?? 'map') ?? []), p]);
  const zoneRows: ZoneRow[] = [...zones].map(([zone, xs]) => {
    const c = (v: string) => xs.filter((p) => p.person === v).length;
    const k = c('yes');
    const n = k + c('no');
    const [lo, hi] = wilson(k, n);
    const sitesOf = (test: (p: Pt) => boolean) => new Set(xs.filter(test).map((p) => p.patch?.properties.id)).size;
    return {
      zone, yes: k, no: c('no'), unclear: c('unclear'), unlabelled: c(''), points: xs.length, k, n,
      value: n ? round(k / n, 4) : null, lo, hi,
      sites_checked: sitesOf((p) => p.person === 'yes' || p.person === 'no'),
      sites_confirmed: sitesOf((p) => p.person === 'yes'),
    };
  });
  const yes = pp.filter((p) => p.person === 'yes');
  const decided = pp.filter((p) => p.person === 'yes' || p.person === 'no');
  return {
    ...pending,
    schedule: null, // the result replaced the schedule line in headline.json
    state: 'human',
    pins: pp.map((p) => ({ id: p.props.point_id, zone: p.props.district ?? '', patch: p.patch?.properties.id ?? '', person: (p.person || null) as People['pins'][number]['person'] })),
    zones: zoneRows,
    five: {
      yes: yes.length,
      no: pp.filter((p) => p.person === 'no').length,
      unclear: pp.filter((p) => p.person === 'unclear').length,
      unlabelled: pp.filter((p) => !p.person).length,
      yes_once: yes.filter((_, i) => i % 4 === 3).length,
      yes_twice: yes.filter((_, i) => i % 4 !== 3).length,
    },
    sites: {
      confirmed: new Set(yes.map((p) => p.patch?.properties.id)).size,
      checked: new Set(decided.map((p) => p.patch?.properties.id)).size,
    },
  };
}

const scheduleText = (inMap: number, controls: number) =>
  `Human blind validation of the map: scheduled for ${DAY} ${SLOT}, ${inMap} points inside the map plus ${controls} controls; the result replaces this line.`;

// ---------------------------------------------------------------- headline (results/headline.json)

const haText = (v: number) => (v >= 1000 ? `${Math.round(v).toLocaleString('en-US')} ha` : `${v.toFixed(1)} ha`);
const pctText = (v: number) => (v * 100 < 1 ? `${(v * 100).toFixed(1)} %` : `${Math.round(v * 100)} %`);

const pct1 = (v: number) => `${(v * 100).toFixed(1)} %`;
const WORDS = 'zero one two three four five six seven eight nine ten eleven twelve'.split(' ');

/** tools/headline.py requirement_text: the task's 50-point line ("met" only with all three measured from people). */
function requirementText(person: number, inside: number, precision: boolean, recallF1: boolean): string {
  const state =
    person >= 50 && precision && recallF1
      ? "met: precision, recall and F1 of the product map are measured from people's labels"
      : person >= 50 && precision
        ? 'partly met: at least 50 points, but only precision is measured; recall and F1 are not (see below)'
        : person >= 50
          ? 'not met yet: at least 50 points, but the precision of the product map from people is still preliminary or withheld, and recall and F1 are not measured'
          : `not met yet: ${person} points so far`;
  return `Manual validation (the task asks for at least 50 points reporting precision, recall and F1): ${state}. Points with a person's label in \`labels/\`: ${person}; decided inside the map: ${inside}.`;
}

/** The site of the false-alarm step, by rule: the largest site holding a point a person labelled "no" (ties: the
 *  smaller id); null before people's labels (server app.py tour_state, tools/headline.py false_alarm_example). */
function falseAlarm(pts: readonly Pt[], s: LabelState): PatchFeature['properties'] | null {
  if (s !== 'human') return null;
  const sites = pts.filter((p) => p.props.v3 === '1' && p.person === 'no' && p.patch).map((p) => p.patch!.properties);
  sites.sort((a, b) => b.area - a.area || a.id.localeCompare(b.id));
  return sites[0] ?? null;
}

/** GET /api/tour/state (team server app.py tour_state): set headline texts, people's k/n/ci, alert counts. */
function buildTourState(h: Headline, people: People, alerts: AlertsLatest, pts: readonly Pt[], s: LabelState): TourState {
  const values: Record<string, string> = {};
  for (const [k, x] of Object.entries(h)) if (x && x.value !== null && x.value !== undefined && x.text) values[`headline.${k}`] = String(x.text);
  const hp = (h.human_v3_points?.value ?? {}) as { k?: number; n?: number; lo?: number | null; hi?: number | null };
  if (hp.k != null && hp.n) {
    values['human.k'] = String(hp.k);
    values['human.n'] = String(hp.n);
    if (hp.lo != null && hp.hi != null) values['human.ci'] = `${hp.lo.toFixed(2)}–${hp.hi.toFixed(2)}`;
  }
  for (const [tier, key] of [['high', 'ai_tier_person'], ['other', 'ai_tier_low_person']] as const) {
    const tv = (h[key]?.value ?? {}) as { k?: number; n?: number };
    if (tv.k != null && tv.n) [values[`human.tier_${tier}_k`], values[`human.tier_${tier}_n`]] = [String(tv.k), String(tv.n)];
  }
  const nNew = sum((alerts.acquisitions ?? []).filter((a) => a.district === 'Bostanlyk').map((a) => a.n_new ?? 0));
  values['alerts.n_new'] = String(nNew);
  const word = WORDS[nNew] ?? String(nNew);
  values['alerts.n_new_word'] = word[0].toUpperCase() + word.slice(1);
  return { human: people.state === 'human' && 'human.k' in values, false_alarm: falseAlarm(pts, s)?.id ?? null, values };
}

function buildHeadline(fc: PatchCollection, meta: Meta, stats: Stats, v: Validation, people: People, s: LabelState, pts: readonly Pt[], hansen: Record<string, string>[]): Headline {
  const h: Headline = {};
  const put = (key: string, value: unknown, text: string, src: string) => (h[key] = { value, text, source: src });
  const ps = fc.features.map((f) => f.properties);
  const sm = stats.summary;
  const ha = (xs: typeof ps) => round(sum(xs.map((p) => p.area)), 2);
  put('funnel_baseline_ha', sm?.loss_baseline_ha ?? null, haText(sm?.loss_baseline_ha ?? 0), 'results/stats.json summary.loss_baseline_ha');
  put('funnel_v2_ha', sm?.loss_v2_candidates_ha ?? null, haText(sm?.loss_v2_candidates_ha ?? 0), 'results/stats.json summary.loss_v2_candidates_ha');
  put('loss_ha', ha(ps), haText(ha(ps)), 'results/stats.json summary.loss_ha');
  put('patches', ps.length, String(ps.length), 'results/stats.json summary.patches');
  put('analysed_share', sm?.analysed_share ?? null, pctText(sm?.analysed_share ?? 0), 'results/stats.json summary.analysed_share');
  for (const d of Object.keys(AI_THRESHOLDS)) {
    const sel = ps.filter((p) => p.district === d);
    put(`${d.toLowerCase()}_patches`, sel.length, String(sel.length), 'results/loss_patches.geojson (count by district)');
    put(`${d.toLowerCase()}_ha`, ha(sel), haText(ha(sel)), 'results/loss_patches.geojson (sum of area by district)');
  }
  // sites inside a protected area (OSM outlines), as tools/headline.py counts them
  const prot = ps.filter((p) => p.protected_area);
  const protPct = ha(ps) ? round(ha(prot) / ha(ps), 4) : 0;
  const PROT = 'results/loss_patches.geojson protected_area (OSM outlines)';
  put('inside_protected_sites', prot.length, String(prot.length), `${PROT}, count`);
  put('inside_protected_ha', ha(prot), haText(ha(prot)), `${PROT}, sum of area`);
  put('inside_protected_pct', protPct, pctText(protPct), `${PROT}, area / total`);
  const areas = [...new Set(prot.map((p) => p.protected_area as string))]
    .map((name) => { const sel = prot.filter((p) => p.protected_area === name); return [name, { sites: sel.length, ha: ha(sel) }] as const; })
    .sort((a, b) => b[1].ha - a[1].ha);
  put('inside_protected_by_area', Object.fromEntries(areas), areas.map(([name, x]) => `${name} ${x.ha.toFixed(2)} ha in ${x.sites} site${x.sites === 1 ? '' : 's'}`).join('; '), PROT);
  for (const g of ['construction', 'other_human_clearing', 'natural_degradation', 'fire'] as const) {
    const sel = ps.filter((p) => p.cause_group === g);
    const sh = ha(ps) ? round(ha(sel) / ha(ps), 4) : 0;
    put(`cause_${g}_patches`, sel.length, String(sel.length), 'results/loss_patches.geojson cause_group');
    put(`cause_${g}_ha`, ha(sel), haText(ha(sel)), 'results/loss_patches.geojson cause_group, area');
    put(`cause_${g}_share`, sh, pctText(sh), 'results/loss_patches.geojson cause_group, area / total');
  }
  const ls = v.label_source ?? { person: 0, ai: 0 };
  // points with a person's label in labels/ (inside the map and controls)
  const lp = s === 'human' ? pts.filter((x) => x.person).length : 0;
  put('labels_person_points', lp, String(lp), 'labels/ (rows whose labeller is a person, P- points)');
  put('labels_person_calibration_points', 12, '12', 'labels/ (CAL- points labelled by a person)');
  put('labels_ai_points', 80, '80', 'labels/ (rows whose labeller is the AI labeller, P- points)');
  put('scored_labels_person', ls.person, String(ls.person), 'results/validation.json label_source.person');
  put('scored_labels_ai', ls.ai, String(ls.ai), 'results/validation.json label_source.ai');
  const v3 = v.loss.find((r) => r.version === 'v3');
  const p = v3?.precision;
  const src = p?.labels ?? {};
  const humanOnly = s === 'human' && (src.person ?? 0) > 0 && !src.ai && p?.value != null;
  const inMapPts = pts.filter((x) => x.props.v3 === '1');
  const controls = pts.filter((x) => x.props.design_stratum === '6' && x.props.v3 === '0' && x.props.v2 === '1');
  const noPeople = `no decided label by a person inside the map yet (blind batch ${DAY} ${SLOT})`;
  const wait = `pending: ${noPeople}`;
  const REQ = 'labels/ (person points), results/validation.json loss[v3] (docs/scoring_plan.md amendment 20)';
  if (humanOnly && p && p.value !== null && p.k !== undefined && p.n) {
    const { k, n } = p;
    const iv = p.lo !== null && p.hi !== null ? `95 % ${p.lo.toFixed(2)}–${p.hi.toFixed(2)}` : 'no interval';
    const word = p.status === 'measured' ? '' : 'preliminary ';
    put('validation_state', 'human', 'human blind labels', 'results/validation.json / results/product_points.csv');
    put('v3_precision_human', p.value, `${word}precision by area ${p.value.toFixed(2)}, 95 % interval ${iv.slice(5)} (Wilson limits of the cells combined); ${k} of ${n} blind human points inside the map are real loss`, 'results/validation.json loss[v3].precision');
    const five = people.five;
    if (five) {
      const fiveRows: [string, number][] = [['yes', five.yes], ['no', five.no], ['unclear', five.unclear], ['yes_read_once', five.yes_once ?? 0], ['yes_read_twice', five.yes_twice ?? 0]];
      for (const [key, x] of fiveRows) put(`v3_points_${key}`, x, String(x), 'results/product_points.csv, results/all_person_labels.csv');
    }
    put('requirement_50', lp >= 50 && p.status === 'measured' ? 'partly_met' : 'not_met', requirementText(lp, n, p.status === 'measured', false), REQ);
    put('human_v3_precision', { value: p.value, k, n, lo: p.lo, hi: p.hi, status: p.status, worst: p.worst ?? null, best: p.best ?? null },
      `${k} of ${n} decided blind person points inside the map are real loss; precision by area ${p.value.toFixed(2)}, ${iv}; status ${p.status}`,
      'results/validation.json loss[v3].precision (every decided label a person\'s)');
    const [lo, hi] = wilson(k, n);
    put('human_v3_points', { k, n, value: round(k / n, 4), lo, hi, status: p.status, unit: 'random point (10 m pixel) inside v3, read blind by a person' },
      `${k} of ${n} points, Wilson ${lo !== null && hi !== null ? `95 % ${lo.toFixed(2)}–${hi.toFixed(2)}` : 'no interval'}`,
      'human_v3_precision k and n; Wilson interval on the points (the area estimate is human_v3_precision.value)');
    const cat = (xs: readonly Pt[], c: string) => xs.filter((x) => x.person && category(x, s) === c).length;
    const counts = {
      confirmed_loss: cat(inMapPts, 'correct'), false_alarm: cat(inMapPts, 'false alarm'), unclear: cat(inMapPts, 'unclear'),
      missed_loss: cat(controls, 'miss'), correct_no_loss: cat(controls, 'correct negative'), controls_unclear: cat(controls, 'unclear'),
      yes_read_once: five?.yes_once ?? null, yes_read_twice: five?.yes_twice ?? null,
    };
    put('human_v3_counts', counts,
      `inside the map: ${counts.confirmed_loss} confirmed loss, ${counts.false_alarm} false alarms, ${counts.unclear} unclear; controls (inside v2, outside v3): ${counts.missed_loss} missed loss, ${counts.correct_no_loss} correct no-loss, ${counts.controls_unclear} unclear; 'yes' read once ${counts.yes_read_once}, read twice ${counts.yes_read_twice}`,
      'results/validation_points.csv (person rows: v3 = 1 inside the map; S6 with v2 = 1, v3 = 0 = controls); results/product_points.csv and results/all_person_labels.csv (readings of each \'yes\')');
  } else {
    put('validation_state', 'pending_human', people.schedule?.text ?? scheduleText(0, 0), 'no person label inside the map in results/validation.json');
    put('requirement_50', 'not_met', requirementText(lp, 0, false, false), REQ);
    for (const k of ['human_v3_precision', 'human_v3_points', 'human_v3_counts']) put(k, null, wait, 'results/validation.json loss[v3].precision');
  }
  // amendment 20: recall and F1 the plan leaves unmeasured are "not measured", whoever labelled the points
  const rule = `not measured: the plan counts recall and F1 as measured only with at least 10 loss points found outside the map and a 95 % floor of at least half the estimate (docs/scoring_plan.md, amendments 1 and 20), which the blind batch alone (${inMapPts.length} points inside v3, ${controls.length} in v2 outside v3) cannot give`;
  put('human_v3_recall', null, rule, 'results/validation.json loss[v3].recall');
  put('human_v3_f1', null, rule, 'results/validation.json loss[v3].f1');
  put('forest_mask_person', null, "pending: no decided map-independent point labelled by a person (the team's point sheets)", 'results/validation.json forest_mask[0]');
  for (const t of ['high', 'low'] as const) {
    const sel = ps.filter((x) => x.ai_tier === t);
    const key = t === 'high' ? 'ai_tier' : 'ai_tier_low';
    put(`${key}_patches`, sel.length, String(sel.length), `results/patch_ai_evidence.csv (ai_tier = ${t}, count)`);
    put(`${key}_ha`, ha(sel), haText(ha(sel)), `results/patch_ai_evidence.csv (ai_tier = ${t}, sum of area)`);
    const m = v.v3_precision_by_ai_tier?.[t];
    if (v.v3_precision_by_ai_tier?.person_labels && m?.n) {
      const val = { k: m.k, n: m.n, value: m.value, lo: m.lo, hi: m.hi, status: m.status, worst: m.worst ?? null, best: m.best ?? null, uncertain: m.uncertain ?? null };
      put(`${key}_person`, val, `people confirm ${m.k} of ${m.n} decided points in the ${t} tier; ${m.line ?? ''}`, `results/validation.json v3_precision_by_ai_tier.${t} (person labels only)`);
    } else {
      put(`${key}_person`, null, `pending: no decided person label in the ${t} tier yet`, `results/validation.json v3_precision_by_ai_tier.${t}`);
    }
  }
  // a false alarm to show: the largest site with a point people counted "no" (ties: the smaller id)
  const alarm = falseAlarm(pts, s);
  if (alarm) {
    const seen = 'MOCK DATA: people saw no loss at this point';
    const pid = pts.find((x) => x.person === 'no' && x.patch?.properties.id === alarm.id)?.props.point_id ?? '';
    put('false_alarm_example', { id: alarm.id, label: seen, point_id: pid, area_ha: alarm.area, year: alarm.year, cause_label: alarm.cause_label ?? null, rule: "largest v3 site containing a point that people counted 'no'" },
      `${alarm.id} (${alarm.area.toFixed(2)} ha): ${seen}`, 'results/validation_points.csv (person, false alarm) + results/loss_patches.geojson (largest site)');
  } else {
    put('false_alarm_example', null, s === 'human' ? "pending: no site labelled 'no' by a person" : wait, 'results/validation_points.csv');
  }
  // the storyboard's "draw" step: a box around the densest group of mock patches, counted with the app's own rule
  const cs = fc.features.map((f) => polygonCentroid(f.geometry));
  const near = (c: [number, number]) => cs.filter((o) => Math.abs(o[0] - c[0]) < 0.04 && Math.abs(o[1] - c[1]) < 0.025).length;
  const [lon, lat] = cs.reduce((best, c) => (near(c) > near(best) ? c : best), cs[0]);
  const box = [[round(lon - 0.04, 3), round(lat - 0.025, 3)], [round(lon + 0.04, 3), round(lat - 0.025, 3)], [round(lon + 0.04, 3), round(lat + 0.025, 3)], [round(lon - 0.04, 3), round(lat + 0.025, 3)]];
  const sel = selectPatches(fc.features, { area: { type: 'polygon', geometry: { type: 'Polygon', coordinates: [[...box, box[0]]] } }, period: { from: 2019, to: 2024 }, causes: CAUSE_ORDER }, meta) ?? [];
  put('draw_area_counts', { sites: sel.length, ha: ha(sel.map((f) => f.properties)), polygon: box, years: [2019, 2024], rule: "sites that intersect the polygon, year in the period (the app's selection rule)" }, `${sel.length} sites, ${ha(sel.map((f) => f.properties)).toFixed(1)} ha`, 'results/loss_patches.geojson, polygon headline.DRAW_AREA = storyboard step \'draw\'');
  // agreement with Hansen by area, from the comparison table (2019–2024, tree cover >= 10 %, v3)
  const hrow = (d: string) => hansen.find((r) => r.district === d && r.hansen_years === '2019–2024' && r.hansen_treecover2000_min === '10' && r.our_map === 'v3');
  const agree = (d: string) => {
    const r = hrow(d);
    const [ov, ours, hh] = [Number(r?.overlap_ha ?? 0), Number(r?.our_loss_ha ?? 0), Number(r?.hansen_loss_ha ?? 0)];
    return { overlap_ha: ov, ours_ha: ours, hansen_ha: hh, precision_like: ours ? round(ov / ours, 4) : 0, recall_like: hh ? round(ov / hh, 4) : 0, f1_like: ours + hh ? round((2 * ov) / (ours + hh), 4) : 0 };
  };
  const [both, bos, zaa] = [agree('Both'), agree('Bostanlyk'), agree('Zaamin')];
  put('hansen_agreement',
    { both, bostanlyk: bos, zaamin: zaa, years: '2019–2024', hansen_treecover2000_min: 10, formula: 'precision-like = overlap / ours; recall-like = overlap / Hansen; F1-like = 2 overlap / (ours + Hansen)' },
    `Agreement with Hansen GFC 2019–2024, tree cover ≥ 10 %, by area (Hansen is not ground truth and is one of v3's tree priors): precision-like ${pct1(both.precision_like)} (${both.overlap_ha.toFixed(2)} / ${both.ours_ha.toFixed(2)} ha), recall-like ${pct1(both.recall_like)} (${both.overlap_ha.toFixed(2)} / ${both.hansen_ha.toFixed(2)} ha), F1-like ${pct1(both.f1_like)} (2 × overlap / (ours + Hansen)); Zaamin ${zaa.overlap_ha.toFixed(2)} of ${zaa.hansen_ha.toFixed(2)} ha`,
    'results/hansen_comparison.csv (2019–2024, tree cover ≥ 10 %, v3)');
  // the two pretrained models' second opinion (an attribute, never validation)
  const high = ps.filter((x) => x.ai_tier === 'high');
  const byD = Object.fromEntries(Object.keys(AI_THRESHOLDS).map((d) => [d, high.filter((x) => x.district === d).length] as const).filter(([, c]) => c > 0));
  const where = Object.keys(byD).length === 1 ? `all in ${Object.keys(byD)[0]}` : Object.entries(byD).map(([d, c]) => `${d} ${c}`).join(', ');
  put('ai_second_opinion', { patches: high.length, of: ps.length, ha: ha(high), by_district: byD },
    `AlphaEarth embedding change above the stable-forest 99th percentile at ${high.length} of ${ps.length} sites, ${haText(ha(high))}, ${where}; rule fixed before the human check (docs/scoring_plan.md amendment 17)`,
    'results/patch_ai_evidence.csv (ai_tier = high)');
  const drop = ps.filter((x) => (x.dw_trees_drop ?? 0) >= 0.1);
  put('dw_drop_patches', drop.length, String(drop.length), 'results/patch_ai_evidence.csv (dw_trees_drop >= 0.10, count)');
  put('dw_drop_ha', ha(drop), haText(ha(drop)), 'results/patch_ai_evidence.csv (dw_trees_drop >= 0.10, sum of area)');
  // what the AI labeller alone said inside v3, over the points whose counted label is still the AI's
  const aiIn = inMapPts.filter((x) => source(x, s) === 'ai');
  const kAi = aiIn.filter((x) => x.ai === 'yes').length;
  const nAi = kAi + aiIn.filter((x) => x.ai === 'no').length;
  if (src.ai && nAi) {
    // only while AI-read labels are counted inside the map (tools/headline.py: never as validation)
    put('ai_reviewer_v3', { k: kAi, n: nAi }, `${kAi} of ${nAi} decided points`, "results/validation_points.csv (rows inside v3 whose counted label is the AI's)");
    const kappa = (v.agreement?.ai_vs_people_loss as { kappa: number | null } | undefined)?.kappa ?? 0;
    put('ai_vs_person_loss_kappa', kappa, kappa.toFixed(2), 'results/validation.json agreement.ai_vs_people_loss');
  }
  return h;
}

// ---------------------------------------------------------------- AI evidence, places, alerts

function buildAiEvidence(fc: PatchCollection): AiEvidence {
  const ps = fc.features.map((f) => f.properties);
  const ha = (xs: typeof ps) => round(sum(xs.map((p) => p.area)), 2);
  const high = ps.filter((p) => p.ai_tier === 'high');
  const drop = ps.filter((p) => (p.dw_trees_drop ?? 0) >= 0.1);
  const ds = Object.keys(AI_THRESHOLDS);
  return {
    tier: {
      high: { patches: high.length, area_ha: ha(high), by_district: Object.fromEntries(ds.map((d) => [d, high.filter((p) => p.district === d).length])) },
      all: { n: ps.length, area_ha: ha(ps) },
      computed: '2026-12-05T22:48+05:00',
      thresholds: { ...AI_THRESHOLDS },
      dataset: 'GOOGLE/SATELLITE_EMBEDDING/V1/ANNUAL',
      licence: 'CC-BY 4.0 (MOCK DATA: synthetic values)',
      citation: 'Brown, C. F. et al. (2025), AlphaEarth Foundations, arXiv:2507.22291',
    },
    dynamic_world: {
      dataset: 'GOOGLE/DYNAMICWORLD/V1',
      licence: 'CC-BY 4.0 (MOCK DATA: synthetic values)',
      threshold: 0.1,
      patches: ps.length,
      area_ha: ha(ps),
      drop: { patches: drop.length, area_ha: ha(drop) },
      drop_by_district: Object.fromEntries(
        ds.map((d) => [d, { patches: drop.filter((p) => p.district === d).length, area_ha: ha(drop.filter((p) => p.district === d)), of: ps.filter((p) => p.district === d).length }]),
      ),
    },
    committed: COMMITTED,
  };
}

const SYL = ['ka', 'ra', 'bu', 'lak', 'say', 'tosh', 'kul', 'bog', 'ota', 'yor', 'chi', 'min', 'zar', 'ob', 'kent', 'su', 'qir', 'dar'];

function buildPlaces(meta: Meta): PlaceCollection {
  const rng = new Rng(4242);
  const aoi = meta.districts.features.map((f) => ({ name: f.properties.name, g: f.geometry as AreaGeom }));
  const word = () => {
    const w = Array.from({ length: rng.int(2, 3) }, () => rng.pick(SYL)).join('');
    return w[0].toUpperCase() + w.slice(1);
  };
  const feats: PlaceCollection['features'] = aoi.map((a) => ({
    type: 'Feature',
    properties: { name: a.name, kind: 'town' },
    geometry: { type: 'Point', coordinates: polygonCentroid(a.g) },
  }));
  const add = (kind: 'village' | 'peak' | 'reservoir', n: number) => {
    for (let i = 0; i < n; i++) {
      const [lon, lat] = inside(rng, aoi);
      const props = kind === 'peak' && i % 6 !== 5 ? { name: word(), kind, ele: rng.int(1800, 4200) } : { name: word(), kind };
      feats.push({ type: 'Feature', properties: props, geometry: { type: 'Point', coordinates: [lon, lat] } });
    }
  };
  add('village', 18);
  add('peak', 14);
  add('reservoir', 2);
  return {
    type: 'FeatureCollection',
    name: 'osm_places',
    attribution: 'MOCK DATA: synthetic place names for development',
    osm_base: '2026-12-05T18:45:50Z',
    features: feats,
    note: 'MOCK DATA: names made up from syllables; the server serves OSM names inside the two districts.',
  };
}

function buildAlerts(meta: Meta): AlertsLatest {
  const rng = new Rng(2507);
  const aoi = meta.districts.features.map((f) => ({ name: f.properties.name, g: f.geometry as AreaGeom }));
  const date = '2025-07-19';
  const acq = aoi.map((a, ai) => {
    const key = a.name.toLowerCase();
    const candidates = Array.from({ length: ai === 0 ? 3 : 0 }, (_, i) => {
      const [lon, lat] = inside(rng, [a]);
      const area = round(rng.range(0.55, 3.5), 2);
      return {
        area_ha: area, lon, lat, mean_drop: round(-rng.range(0.15, 0.5), 3), valid_share: 1,
        repeat_share: round(rng.range(0.5, 1), 3), tree_share: round(rng.range(0.6, 0.98), 3), status: 'requires_review',
        links: {
          scene: `https://browser.dataspace.copernicus.eu/?zoom=15&lat=${lat}&lng=${lon}&datasetId=S2_L1C_CDAS`,
          map: `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=16/${lat}/${lon}`,
        },
        confirmed: true, on_tree_land: true, tree_area_ha: round(area * 0.8, 2),
        id: `ALR-${a.name.slice(0, 3).toUpperCase()}-${date.replace(/-/g, '')}-${String(i + 1).padStart(4, '0')}`,
        stage: 'alert', ai_preview: 'MOCK DATA: no AI preview in the mock.',
      };
    });
    const newHa = round(sum(candidates.map((c) => c.area_ha)), 2);
    return {
      district: a.name, key, date, reference_summer: 2024, mode: 'two_dates', min_alert_ha: 0.5, land: 'product_tree_land',
      valid_share: 1, status: 'assessed', reason: null, confirm_date: '2025-07-14', n_new: candidates.length, n_known_v3: 0,
      n_raw: 900 + ai * 300, truncated: false,
      funnel: {
        single_date: { n: 900 + ai * 300, area_ha: 700.5 }, two_dates: { n: 760, area_ha: 620.1 }, tree_land: { n: 40, area_ha: 9.4 },
        size_floor: { n: candidates.length, area_ha: newHa }, known_v3: { single_date: { n: 2, area_ha: 1.1 }, alerts: { n: 0, area_ha: 0 } },
      },
      candidates, known_v3: [], coverage: 1, domain_ha: 12000.5, scene_offset: 0.01, confirm_scene_offset: -0.004, new_area_ha: newHa,
      geojson: `results/alerts/candidates_${key}_${date}.geojson`,
    };
  });
  return {
    schema: 'archa-alerts/1',
    generated_at: '2026-12-05T18:46:57+00:00',
    mode: 'replay',
    disclaimer: 'Candidates seen on two acquisitions, none validated',
    method: {
      level: 'L1C', forest_ndvi_l1c: THRESHOLDS.forest_ndvi, loss_dndvi_l1c: THRESHOLDS.loss_dndvi, mmu_ha: 0.1, season: '06-01..08-15',
      min_alert_ha: 0.5, valid_min: 0.5, note: 'MOCK DATA: synthetic replay of one acquisition for development',
    },
    acquisitions: acq,
    messages: acq.map((q) => `Archa forest alert: ${q.district}, Sentinel-2 acquisition ${date}\nMOCK DATA: ${q.n_new} candidates.\nCandidates seen on two acquisitions, none validated.`),
    delivery: acq.map((q) => ({ district: q.district, date, channel: 'dry_run', sent: false, detail: 'printed only' })),
    ai_preview: { source: `results/alerts/replay_${date}/ai_preview.json`, note: 'MOCK DATA: no AI preview in the mock' },
  };
}

// ---------------------------------------------------------------- downloads (GET /api/downloads, /api/downloads/{id})

export interface DownloadFile {
  body: string | Uint8Array;
  /** Content-Type, as server/downloads.py picks it by suffix */
  type: string;
}

const MD = (title: string) =>
  `# ${title}\n\nMOCK DATA. This file is generated by \`npm run dev:mock\` for development; \`archa serve\` serves the team's document here.\n`;

/** [id, group, title, format, licence, note, name, path] of the catalogue entries the mock can produce. */
const CATALOGUE: readonly [string, string, string, string, string, string, string, string][] = [
  ['patches_geojson', 'Loss patches', 'Loss patches, GeoJSON', 'GEOJSON', 'CC BY 4.0, ODbL (OSM fields)', 'WGS 84; one feature per patch', 'loss_patches.geojson', 'results/loss_patches.geojson'],
  ['patches_csv', 'Loss patches', 'Loss patches, CSV', 'CSV', 'CC BY 4.0, ODbL (OSM fields)', 'one row per patch, with a centre point', 'loss_patches.csv', 'results/loss_patches.csv'],
  ['by_year_district', 'Tables', 'Loss by year, district and presumed cause', 'CSV', 'CC BY 4.0, ODbL (OSM fields)', 'CSV', 'loss_by_year_district_cause.csv', 'results/loss_by_year_district_cause.csv'],
  ['by_year_unit', 'Tables', 'Loss by year and area', 'CSV', 'CC BY 4.0', 'CSV', 'loss_by_year_unit.csv', 'results/loss_by_year_unit.csv'],
  ['ai_evidence', 'Tables', 'AI evidence per patch (AlphaEarth, Dynamic World)', 'CSV', 'CC BY 4.0', 'CSV; an attribute, not validation', 'patch_ai_evidence.csv', 'results/patch_ai_evidence.csv'],
  ['stats', 'Tables', 'Summary statistics', 'JSON', 'CC BY 4.0', 'JSON', 'stats.json', 'results/stats.json'],
  ['validation_points', 'Validation', 'Validation points with their labels', 'CSV', 'CC BY 4.0', 'CSV; label_source says person or AI', 'validation_points.csv', 'results/validation_points.csv'],
  ['validation_json', 'Validation', 'Scores, intervals and counts', 'JSON', 'CC BY 4.0', 'JSON', 'validation.json', 'results/validation.json'],
  ['hansen', 'Validation', 'Comparison with Hansen GFC', 'CSV', 'CC BY 4.0', 'CSV', 'hansen_comparison.csv', 'results/hansen_comparison.csv'],
  ['labels_zip', 'Validation', 'All label files', 'ZIP', 'CC BY 4.0', 'zip of labels/*.csv; AI labels are marked in the labeler column', 'archa_labels.zip', 'labels/labels_*.csv'],
  ['accuracy_report', 'Reports', 'Accuracy report', 'MD', 'CC BY 4.0', 'Markdown', 'ACCURACY_REPORT.md', 'docs/ACCURACY_REPORT.md'],
  ['scoring_plan', 'Reports', 'Scoring plan, written before the labels', 'MD', 'CC BY 4.0', 'Markdown', 'scoring_plan.md', 'docs/scoring_plan.md'],
  ['ai_usage', 'Reports', 'How AI was used', 'MD', 'CC BY 4.0', 'Markdown', 'ai_usage.md', 'docs/ai_usage.md'],
  ['data_licences', 'Reports', 'Data sources and licences', 'MD', 'CC BY 4.0', 'Markdown', 'data_licences.md', 'docs/data_licences.md'],
];

const TYPES: Record<string, string> = {
  MD: 'text/markdown; charset=utf-8', CSV: 'text/csv; charset=utf-8', JSON: 'application/json', GEOJSON: 'application/geo+json', ZIP: 'application/zip',
};

// ---------------------------------------------------------------- one state

export interface StateAnswers {
  validation: Validation;
  people: People;
  headline: Headline;
  tour: TourState;
  points: ValidationPointCollection;
  downloads: { items: unknown[]; licence_note: string };
  files: Map<string, DownloadFile & { name: string }>;
}

export interface Extras {
  aiEvidence: AiEvidence;
  places: PlaceCollection;
  alerts: AlertsLatest;
  states: Record<LabelState, StateAnswers>;
}

/** labels.csv (generate.ts) becomes the only file of the labels zip, which `zip` builds. */
export function buildExtras(fc: PatchCollection, meta: Meta, stats: Stats, labelsCsv: string, zip: (files: Record<string, string>) => Uint8Array): Extras {
  const pts = buildPoints(fc, meta);
  const inMap = pts.filter((p) => p.props.v3 === '1').length;
  const hansen = hansenRows(fc, stats);
  const aiEvidence = buildAiEvidence(fc);
  const alerts = buildAlerts(meta);
  const rows = patchRows(fc.features);
  const one = (s: LabelState): StateAnswers => {
    const validation = buildValidation(pts, fc, stats, s);
    const people = buildPeople(pts, hansen, s, inMap, pts.length - inMap);
    const points = pointsAnswer(pts, s);
    const pointRows = points.features.map((f) => f.properties as Record<string, unknown>);
    const pointCols = Object.keys(pointRows[0] ?? {}).filter((k) => k !== 'id');
    const bodies: Record<string, string | Uint8Array> = {
      patches_geojson: JSON.stringify(fc),
      patches_csv: patchesCsv(rows),
      by_year_district: summaryTable(fc.features),
      by_year_unit: csv(['unit', 'unit_type', 'year', 'loss_ha'], stats.by_unit.map((u) => [u.unit, u.unit_type, u.year, u.loss_ha])),
      ai_evidence: csv(['id', 'district', 'ai_change', 'ai_tier', 'dw_trees_drop'], fc.features.map((f) => [f.properties.id, f.properties.district, f.properties.ai_change, f.properties.ai_tier, f.properties.dw_trees_drop])),
      stats: JSON.stringify(stats, null, 1),
      validation_points: csv([...pointCols, 'lon', 'lat'], points.features.map((f) => [...pointCols.map((k) => (f.properties as Record<string, unknown>)[k]), ...f.geometry.coordinates])),
      validation_json: JSON.stringify(validation, null, 1),
      hansen: csv(Object.keys(hansen[0] ?? {}), hansen.map((r) => Object.values(r))),
      labels_zip: zip({ 'labels/labels_mock.csv': labelsCsv, 'labels/README.txt': 'MOCK DATA: synthetic labels for development.\n' }),
      accuracy_report: MD('Accuracy report'),
      scoring_plan: MD('Scoring plan'),
      ai_usage: MD('How AI was used'),
      data_licences: MD('Data sources and licences'),
    };
    const files = new Map<string, DownloadFile & { name: string }>();
    const items = CATALOGUE.map(([id, group, title, format, licence, note, name, path]) => {
      const body = bodies[id];
      files.set(id, { body, type: TYPES[format] ?? 'application/octet-stream', name });
      const bytes = id === 'labels_zip' ? new TextEncoder().encode(labelsCsv).length : typeof body === 'string' ? new TextEncoder().encode(body).length : body.length;
      return { id, group, title, format, bytes, approx: id === 'labels_zip', licence, note, name, url: `/api/downloads/${id}`, path };
    });
    const headline = buildHeadline(fc, meta, stats, validation, people, s, pts, hansen);
    return {
      validation,
      people,
      headline,
      tour: buildTourState(headline, people, alerts, pts, s),
      points,
      downloads: {
        items,
        licence_note: 'MOCK DATA. Our results are CC BY 4.0, credit "Team Archa, Uzspace Hackathon 2026"; fields derived from OpenStreetMap are ODbL 1.0; code is MIT (docs/data_licences.md).',
      },
      files,
    };
  };
  return { aiEvidence, places: buildPlaces(meta), alerts, states: { pending: one('pending'), human: one('human') } };
}
