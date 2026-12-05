// Data access: plain fetch + TanStack Query. Same URLs in every mode:
// dev proxies /api and /tiles to `archa serve` (127.0.0.1:8000); `npm run dev:mock` answers them from web/mock.
import { useMutation, useQuery } from '@tanstack/react-query';
import type { ExportRequest, Meta, PatchCollection, PatchDetail, Stats, Validation } from './types';

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { signal, headers: { Accept: 'application/json' } });
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw e;
    throw new ApiError(0, `Can't reach the Archa server for ${path}. Is \`archa serve\` running?`);
  }
  if (!res.ok) {
    // The dev proxy answers an empty 5xx when `archa serve` is down.
    const body = await res.text().catch(() => '');
    const hint = res.status >= 500 && !body.trim() ? ' Is `archa serve` running?' : '';
    throw new ApiError(res.status, `${res.status} ${res.statusText || 'Error'} on ${path}.${hint}`);
  }
  // An HTML page here means the request fell through to the app itself (wrong server or route).
  if (!(res.headers.get('Content-Type') ?? '').includes('json')) {
    throw new ApiError(res.status, `${path} did not answer with JSON. Is \`archa serve\` running on this address?`);
  }
  return (await res.json()) as T;
}

/** Server error text. FastAPI answers { detail: string }, or { detail: [{ msg }] } for a malformed request. */
async function errorDetail(res: Response, fallback: string): Promise<string> {
  const text = await res.text().catch(() => '');
  try {
    const d = (JSON.parse(text) as { detail?: unknown }).detail;
    if (typeof d === 'string' && d.trim()) return d.trim();
    const msg = Array.isArray(d) ? (d[0] as { msg?: unknown } | undefined)?.msg : undefined;
    if (typeof msg === 'string' && msg.trim()) return `${fallback}: ${msg.trim()}`;
  } catch {
    // not JSON: fall through
  }
  if (res.status >= 500 && !text.trim()) return `${fallback}. Is \`archa serve\` running?`;
  return fallback;
}

const NO_UNITS = (): Meta['districts'] => ({ type: 'FeatureCollection', features: [] });
const isYear = (y: unknown): y is number => Number.isInteger(y);
const str = (v: unknown) => (typeof v === 'string' ? v : '');

/**
 * Meta from an older or half-finished server can miss parts of the contract (brief §5.2). The screens read
 * `years.loss`, the unit lists, `layers` and `sensor` everywhere, so the gaps are filled here once: a missing
 * part degrades its own block ("No legend", "Not computed") instead of crashing the app.
 */
export function normalizeMeta(raw: Meta): Meta {
  const m = (raw ?? {}) as Partial<Meta>;
  const loss = Array.isArray(m.years?.loss) ? m.years.loss.filter(isYear).sort((a, b) => a - b) : [];
  const sensor = (m.sensor ?? {}) as Partial<Meta['sensor']>;
  return {
    ...(m as Meta),
    districts: Array.isArray(m.districts?.features) ? m.districts : NO_UNITS(),
    protected_areas: Array.isArray(m.protected_areas?.features) ? m.protected_areas : NO_UNITS(),
    // The brief's study period when the server sends none: base summer 2018, loss years 2019–2025.
    years: {
      base: isYear(m.years?.base) ? m.years.base : 2018,
      loss: loss.length ? loss : [2019, 2020, 2021, 2022, 2023, 2024, 2025],
    },
    sensor: {
      name: str(sensor.name),
      level: sensor.level === 'L2A' ? 'L2A' : 'L1C',
      window: str(sensor.window),
      area_crs: str(sensor.area_crs),
      caption: str(sensor.caption),
    },
    layers: Array.isArray(m.layers) ? m.layers : [],
    priority_rule: str(m.priority_rule),
    method_version: str(m.method_version),
    build: { commit: str(m.build?.commit), built_at: str(m.build?.built_at) },
    attribution: Array.isArray(m.attribution) ? m.attribution.filter((a): a is string => typeof a === 'string') : [],
  };
}

export const api = {
  health: (signal?: AbortSignal) => getJson<{ ok: boolean }>('/api/health', signal),
  meta: (signal?: AbortSignal) => getJson<Meta>('/api/meta', signal).then(normalizeMeta),
  patches: (signal?: AbortSignal) => getJson<PatchCollection>('/api/patches', signal),
  patch: (id: string, signal?: AbortSignal) => getJson<PatchDetail>(`/api/patches/${encodeURIComponent(id)}`, signal),
  stats: (signal?: AbortSignal) => getJson<Stats>('/api/stats', signal),
  validation: (signal?: AbortSignal) => getJson<Validation>('/api/validation', signal),

  /** POST /api/export → zip. The file name comes from Content-Disposition when the server sends one. */
  async exportZip(req: ExportRequest): Promise<{ blob: Blob; filename: string | null }> {
    let res: Response;
    try {
      res = await fetch('/api/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/zip' },
        body: JSON.stringify(req),
      });
    } catch {
      throw new ApiError(0, "Can't reach the Archa server to export. Is `archa serve` running?");
    }
    if (!res.ok) throw new ApiError(res.status, await errorDetail(res, `Export failed (${res.status})`));
    const cd = res.headers.get('Content-Disposition') ?? '';
    const m = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(cd);
    return { blob: await res.blob(), filename: m ? decodeURIComponent(m[1]) : null };
  },
};

export const queryKeys = {
  meta: ['meta'] as const,
  patches: ['patches'] as const,
  patch: (id: string | null) => ['patch', id] as const,
  stats: ['stats'] as const,
  validation: ['validation'] as const,
};

export const useMeta = () => useQuery({ queryKey: queryKeys.meta, queryFn: ({ signal }) => api.meta(signal) });
export const usePatches = () => useQuery({ queryKey: queryKeys.patches, queryFn: ({ signal }) => api.patches(signal) });
export const useStats = () => useQuery({ queryKey: queryKeys.stats, queryFn: ({ signal }) => api.stats(signal) });
export const useValidation = () =>
  useQuery({ queryKey: queryKeys.validation, queryFn: ({ signal }) => api.validation(signal) });
export const usePatchDetail = (id: string | null) =>
  useQuery({
    queryKey: queryKeys.patch(id),
    queryFn: ({ signal }) => api.patch(id as string, signal),
    enabled: id !== null,
  });
export const useExportZip = () => useMutation({ mutationFn: api.exportZip });

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  return typeof e === 'string' ? e : 'Something went wrong';
}

/** A sentence for people; errorMessage() keeps the technical text for the console and tooltips. */
export function plainError(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 0) return "Can't reach the Archa server. Check the connection and try again.";
    if (e.status === 404) return 'Not found on the server.';
    if (e.status === 422) return errorMessage(e); // the server's own validation message
    // 2xx that is not JSON: the request reached something that is not the Archa API
    if (e.status >= 200 && e.status < 300) return "The server's answer could not be read. Try again.";
    return `The server couldn't answer (HTTP ${e.status}). Try again.`;
  }
  // A plain Error made by this app already carries a sentence for people (the validation blocks' render error);
  // TypeError, SyntaxError and the like carry engine text, so they get the generic sentence.
  if (e instanceof Error && Object.getPrototypeOf(e) === Error.prototype) return e.message;
  return 'Something went wrong. Try again.';
}
