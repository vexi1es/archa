// Data for the Validation, About and Data screens from server/downloads.py. Kept beside the screens (not in
// api/client.ts) so the shared client stays untouched; same fetch rules: JSON or an error with a reason.
import { useQuery } from '@tanstack/react-query';
import type { Metric, Validation } from '@/api/types';

async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { signal, headers: { Accept: 'application/json' } });
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw e;
    throw new Error(`Can't reach the Archa server for ${path}.`);
  }
  if (!res.ok) throw new Error(`${res.status} ${res.statusText || 'Error'} on ${path}.`);
  if (!(res.headers.get('Content-Type') ?? '').includes('json')) throw new Error(`${path} did not answer with JSON.`);
  return (await res.json()) as T;
}

export interface HeadlineItem {
  value: unknown;
  text: string;
  source?: string;
}
export type Headline = Record<string, HeadlineItem | undefined>;

export interface Stamp {
  day: string;
  time: string;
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

export interface People {
  schedule: { day: string; start: string; end: string; in_map: number; controls: number; text: string } | null;
  committed: { rules?: Stamp; ai_tier?: Stamp };
  state: 'pending' | 'human';
  pins: { id: string; zone: string; patch: string; person: 'yes' | 'no' | 'unclear' | null }[];
  zones: ZoneRow[];
  five: { yes: number; no: number; unclear: number; unlabelled: number; yes_once?: number; yes_twice?: number } | null;
  sites: { confirmed: number; checked: number } | null;
  hansen: Record<string, string>[] | null;
}

export interface AiEvidence {
  tier: {
    high: { patches: number; area_ha: number } | null;
    all: { n: number; area_ha: number } | null;
    computed: string | null;
    thresholds: Record<string, number>;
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

export interface DownloadItem {
  id: string;
  group: string;
  title: string;
  format: string;
  bytes: number;
  approx: boolean;
  licence: string;
  note: string;
  name: string;
  url: string;
  path: string;
}

/** Fields of /api/validation the shared type does not list yet. */
export type TierMetric = Metric & {
  k?: number;
  n?: number;
  worst?: number | null;
  best?: number | null;
  uncertain?: number;
  pixels?: number;
  cells?: { cell: string; pixels: number; yes: number; no: number; unclear: number }[];
};
export type ValidationFull = Validation & {
  year_agreement?: Metric | null;
  cause_agreement?: Metric | null;
  label_source?: { person?: number; ai?: number } | null;
  s7_labelled_by_people?: { k: number; n: number } | null;
  n_types_points?: number | null;
  agreement?: Record<string, { kappa: number | null; raw: number | null; n: number } | string> | null;
  v3_precision_by_ai_tier?: { rule?: string; person_labels?: number; high?: TierMetric; low?: TierMetric } | null;
};

const opts = { staleTime: 60_000 } as const;

export const useHeadline = () =>
  useQuery({ queryKey: ['headline'], queryFn: ({ signal }) => getJson<Headline>('/api/headline', signal), ...opts });
export const usePeople = () =>
  useQuery({ queryKey: ['people'], queryFn: ({ signal }) => getJson<People>('/api/validation/people', signal), ...opts });
export const useAiEvidence = () =>
  useQuery({ queryKey: ['ai_evidence'], queryFn: ({ signal }) => getJson<AiEvidence>('/api/ai_evidence', signal), ...opts });
export const useDownloads = () =>
  useQuery({
    queryKey: ['downloads'],
    queryFn: ({ signal }) => getJson<{ items: DownloadItem[]; licence_note: string }>('/api/downloads', signal),
    ...opts,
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

/** Docs open as text in a new tab. */
export const docHref = (id: string) => `/api/downloads/${id}?inline=1`;
