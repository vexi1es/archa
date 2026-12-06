// Data for the Validation, About and Data screens from server/downloads.py (GET /api/headline, /api/validation/people,
// /api/ai_evidence, /api/downloads). Same fetch and error rules as api/client.ts (ApiError, so plainError() gives
// people a sentence); the shapes live in api/types.ts. Each answer is normalised here once: a block the server
// could not fill arrives as null or empty, never half-filled, so a screen shows "not available" instead of crashing.
import { useQuery } from '@tanstack/react-query';
import { getJson, retryOnce } from '@/api/client';
import type { AiEvidence, Downloads, Headline, People, Stamp, Validation } from '@/api/types';

export type {
  AiEvidence,
  DownloadItem,
  Downloads,
  Headline,
  HeadlineItem,
  People,
  Stamp,
  TierMetric,
  ZoneRow,
} from '@/api/types';

/** The validation answer with every optional block of the current server (now all in api/types.ts). */
export type ValidationFull = Validation;

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const strOrNull = (x: unknown): string | null => (typeof x === 'string' && x.trim() ? x : null);

function stamps(x: unknown): { rules?: Stamp; ai_tier?: Stamp } {
  if (!isObj(x)) return {};
  const one = (s: unknown): Stamp | undefined =>
    isObj(s) && typeof s.day === 'string' && typeof s.time === 'string' ? { day: s.day, time: s.time } : undefined;
  const out: { rules?: Stamp; ai_tier?: Stamp } = {};
  const rules = one(x.rules);
  const tier = one(x.ai_tier);
  if (rules) out.rules = rules;
  if (tier) out.ai_tier = tier;
  return out;
}

export function normalizeHeadline(raw: unknown): Headline {
  if (!isObj(raw)) return {};
  const out: Headline = {};
  for (const [k, v] of Object.entries(raw)) {
    if (isObj(v) && typeof v.text === 'string') out[k] = { value: v.value ?? null, text: v.text, source: strOrNull(v.source) ?? undefined };
  }
  return out;
}

export function normalizePeople(raw: unknown): People {
  const p = isObj(raw) ? raw : {};
  const s = p.schedule;
  const schedule =
    isObj(s) && typeof s.day === 'string' && typeof s.start === 'string' && typeof s.end === 'string' && isNum(s.in_map) && isNum(s.controls)
      ? { day: s.day, start: s.start, end: s.end, in_map: s.in_map, controls: s.controls, text: typeof s.text === 'string' ? s.text : '' }
      : null;
  const five = isObj(p.five) && isNum(p.five.yes) && isNum(p.five.no) ? (p.five as People['five']) : null;
  const sites = isObj(p.sites) && isNum(p.sites.confirmed) && isNum(p.sites.checked) ? (p.sites as People['sites']) : null;
  return {
    schedule,
    committed: stamps(p.committed),
    state: p.state === 'human' ? 'human' : 'pending',
    pins: Array.isArray(p.pins) ? (p.pins.filter((x) => isObj(x) && typeof x.id === 'string') as People['pins']) : [],
    zones: Array.isArray(p.zones) ? (p.zones.filter((z) => isObj(z) && typeof z.zone === 'string') as People['zones']) : [],
    five,
    sites,
    hansen: Array.isArray(p.hansen) ? (p.hansen.filter(isObj) as People['hansen']) : null,
  };
}

export function normalizeAiEvidence(raw: unknown): AiEvidence {
  const a = isObj(raw) ? raw : {};
  let tier: AiEvidence['tier'] = null;
  if (isObj(a.tier)) {
    const t = a.tier;
    const high = isObj(t.high) && isNum(t.high.patches) && isNum(t.high.area_ha) ? (t.high as NonNullable<AiEvidence['tier']>['high']) : null;
    const all = isObj(t.all) && isNum(t.all.n) && isNum(t.all.area_ha) ? { n: t.all.n, area_ha: t.all.area_ha } : null;
    const thresholds: Record<string, number | null> = {};
    if (isObj(t.thresholds)) for (const [d, v] of Object.entries(t.thresholds)) thresholds[d] = isNum(v) ? v : null;
    tier = {
      high,
      all,
      computed: strOrNull(t.computed),
      thresholds,
      dataset: strOrNull(t.dataset),
      licence: strOrNull(t.licence),
      citation: strOrNull(t.citation),
    };
  }
  let dw: AiEvidence['dynamic_world'] = null;
  const d = a.dynamic_world;
  if (isObj(d) && isNum(d.threshold) && isNum(d.patches) && isNum(d.area_ha) && isObj(d.drop) && isNum(d.drop.patches) && isNum(d.drop.area_ha)) {
    const byDistrict: Record<string, { patches: number; area_ha: number; of: number }> = {};
    if (isObj(d.drop_by_district)) {
      for (const [k, v] of Object.entries(d.drop_by_district)) {
        if (isObj(v) && isNum(v.patches) && isNum(v.area_ha) && isNum(v.of)) byDistrict[k] = { patches: v.patches, area_ha: v.area_ha, of: v.of };
      }
    }
    dw = {
      dataset: typeof d.dataset === 'string' ? d.dataset : '',
      licence: typeof d.licence === 'string' ? d.licence : '',
      threshold: d.threshold,
      patches: d.patches,
      area_ha: d.area_ha,
      drop: { patches: d.drop.patches, area_ha: d.drop.area_ha },
      drop_by_district: byDistrict,
    };
  }
  return { tier, dynamic_world: dw, committed: stamps(a.committed) };
}

export function normalizeDownloads(raw: unknown): Downloads {
  const r = isObj(raw) ? raw : {};
  const items = (Array.isArray(r.items) ? r.items : [])
    .filter((x): x is Record<string, unknown> => isObj(x) && typeof x.id === 'string' && typeof x.url === 'string')
    .map((x) => ({
      id: x.id as string,
      group: typeof x.group === 'string' ? x.group : '',
      title: typeof x.title === 'string' && x.title ? x.title : (x.id as string),
      format: typeof x.format === 'string' ? x.format.toUpperCase() : '',
      bytes: isNum(x.bytes) ? x.bytes : 0,
      approx: x.approx === true,
      licence: typeof x.licence === 'string' ? x.licence : '',
      note: typeof x.note === 'string' ? x.note : '',
      name: typeof x.name === 'string' ? x.name : '',
      url: x.url as string,
      path: typeof x.path === 'string' ? x.path : '',
    }));
  return { items, licence_note: typeof r.licence_note === 'string' ? r.licence_note : '' };
}

// Headline and the people's tally change when the team scores new labels: re-read when a screen opens after a
// minute (the validation answer beside them does the same). AI evidence and the file list are fixed per run.
const live = { staleTime: 60_000, retry: retryOnce } as const;
const fixed = { retry: retryOnce } as const;

export const useHeadline = () =>
  useQuery({
    queryKey: ['headline'],
    queryFn: ({ signal }) => getJson<unknown>('/api/headline', signal).then(normalizeHeadline),
    ...live,
  });
export const usePeople = () =>
  useQuery({
    queryKey: ['people'],
    queryFn: ({ signal }) => getJson<unknown>('/api/validation/people', signal).then(normalizePeople),
    ...live,
  });
export const useAiEvidence = () =>
  useQuery({
    queryKey: ['ai_evidence'],
    queryFn: ({ signal }) => getJson<unknown>('/api/ai_evidence', signal).then(normalizeAiEvidence),
    ...fixed,
  });
export const useDownloads = () =>
  useQuery({
    queryKey: ['downloads'],
    queryFn: ({ signal }) => getJson<unknown>('/api/downloads', signal).then(normalizeDownloads),
    ...fixed,
  });

/** "162 KB", "1.4 MB". */
export function formatBytes(b: number): string {
  if (!Number.isFinite(b)) return '';
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${Math.round(b / 1024)} KB`;
  return `${(b / 1024 / 1024).toFixed(1)} MB`;
}

/** The run files were once written through a cp1251 console: "вЉҐ" is "≥". */
export function fixText(s: string): string {
  return s
    .replace(/вЉҐ/g, '≥')
    .replace(/вЂ“/g, '–')
    .replace(/вЂ”/g, '—')
    .replace(/вЂ¦/g, '…')
    .replace(/в†’/g, '→');
}

/** Docs open as text in a new tab (the server serves .md, .csv and .json inline; other files download). */
export const docHref = (id: string) => `/api/downloads/${encodeURIComponent(id)}?inline=1`;
