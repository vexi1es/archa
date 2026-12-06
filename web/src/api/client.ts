// Data access: plain fetch + TanStack Query. Same URLs in every mode:
// dev proxies /api, /tiles and /terrain to `archa serve` (127.0.0.1:8010); `npm run dev:mock` answers them from web/mock.
import { useMutation, useQuery } from '@tanstack/react-query';
import type {
  AlertsLatest,
  ExportRequest,
  Health,
  Meta,
  PatchCollection,
  PatchDetail,
  PlaceCollection,
  Stats,
  TilesMissing,
  TilesMissingRequest,
  Validation,
  ValidationPointCollection,
} from './types';

/**
 * Every failed request. `message` is always a sentence for people (copy K: no server names, commands or bare status
 * lines reach the screen, tooltips included); the technical text is in `detail` and, in dev, in the console.
 */
export class ApiError extends Error {
  readonly status: number;
  /** request, HTTP status and the server's answer: for the console, never for the screen */
  readonly detail: string;
  constructor(status: number, message: string, detail: string = message) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.detail = detail;
  }
}

function sentence(status: number): string {
  if (status === 0) return "Can't reach the Archa server. Check the connection and try again.";
  if (status === 404) return 'Not found on the server.';
  // 2xx that is not JSON: the request reached something that is not the Archa API
  if (status >= 200 && status < 300) return "The server's answer could not be read. Try again.";
  return `The server couldn't answer (HTTP ${status}). Try again.`;
}

function fail(status: number, detail: string, message: string = sentence(status)): ApiError {
  if (import.meta.env.DEV) console.warn('[archa api]', detail);
  return new ApiError(status, message, detail);
}

/**
 * GET (or POST with `body`) and parse JSON. Every failure is an ApiError (status 0 = no answer); an AbortError
 * passes through untouched for TanStack Query.
 */
export async function getJson<T>(path: string, signal?: AbortSignal, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(
      path,
      body === undefined
        ? { signal, headers: { Accept: 'application/json' } }
        : { method: 'POST', signal, headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
    );
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw e;
    throw fail(0, `${path}: no answer (${e instanceof Error ? e.message : String(e)}). Is \`archa serve\` running?`);
  }
  if (!res.ok) {
    // The dev proxy answers an empty 5xx when `archa serve` is down.
    const text = await res.text().catch(() => '');
    const hint = res.status >= 500 && !text.trim() ? ' Is `archa serve` running?' : '';
    throw fail(res.status, `${res.status} ${res.statusText || 'Error'} on ${path}: ${text.trim().slice(0, 200)}${hint}`);
  }
  // An HTML page here means the request fell through to the app itself (wrong server or route).
  if (!(res.headers.get('Content-Type') ?? '').includes('json')) {
    throw fail(res.status, `${path} did not answer with JSON. Is \`archa serve\` running on this address?`);
  }
  return (await res.json()) as T;
}

/**
 * A failed export. FastAPI answers { detail: string } (shown, worded for people) or { detail: [{ msg }] } for a
 * malformed request (the UI never sends one).
 */
async function exportFailure(res: Response): Promise<ApiError> {
  const text = await res.text().catch(() => '');
  let d: unknown;
  try {
    d = (JSON.parse(text) as { detail?: unknown }).detail;
  } catch {
    // not JSON
  }
  const detail = `POST /api/export: ${res.status} ${res.statusText || 'Error'} ${text.trim().slice(0, 300) || '(empty answer). Is `archa serve` running?'}`;
  if (res.status !== 422) return fail(res.status, detail);
  if (typeof d !== 'string' || !d.trim()) return fail(422, detail, 'The server could not read this export request.');
  // the server's sentence, in the screen's words (decision 1: a site, never a patch)
  const none = /^No loss patches in (\d{4})\D+(\d{4}) for this area$/.exec(d.trim());
  return fail(422, detail, none ? `No sites in ${none[1]}–${none[2]} for this area.` : d.trim());
}

/**
 * Retry policy for every query: one more try after a network error or a 5xx; none after a 4xx (a missing patch
 * stays missing, and its error shows a second sooner).
 */
export function retryOnce(failures: number, error: Error): boolean {
  if (error instanceof ApiError && error.status >= 400 && error.status < 500) return false;
  return failures < 1;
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
    layers: Array.isArray(m.layers) ? m.layers.filter((l) => l && typeof l.id === 'string' && typeof l.tiles === 'string') : [],
    priority_rule: str(m.priority_rule),
    method_version: str(m.method_version),
    build: { commit: str(m.build?.commit), built_at: str(m.build?.built_at) },
    attribution: Array.isArray(m.attribution) ? m.attribution.filter((a): a is string => typeof a === 'string') : [],
    thresholds: m.thresholds && typeof m.thresholds === 'object' ? m.thresholds : null,
    terrain: m.terrain && typeof m.terrain.tiles === 'string' ? m.terrain : null,
    hires: m.hires && typeof m.hires.tiles === 'string' ? m.hires : null,
  };
}

export const api = {
  health: (signal?: AbortSignal) => getJson<Health>('/api/health', signal),
  meta: (signal?: AbortSignal) => getJson<Meta>('/api/meta', signal).then(normalizeMeta),
  patches: (signal?: AbortSignal) => getJson<PatchCollection>('/api/patches', signal),
  patch: (id: string, signal?: AbortSignal) => getJson<PatchDetail>(`/api/patches/${encodeURIComponent(id)}`, signal),
  stats: (signal?: AbortSignal) => getJson<Stats>('/api/stats', signal),
  validation: (signal?: AbortSignal) => getJson<Validation>('/api/validation', signal),
  places: (signal?: AbortSignal) => getJson<PlaceCollection>('/api/places', signal),
  validationPoints: (signal?: AbortSignal) => getJson<ValidationPointCollection>('/api/validation-points', signal),

  /** null before the alerts check has run: the server answers 204 No Content. */
  async alertsLatest(signal?: AbortSignal): Promise<AlertsLatest | null> {
    let res: Response;
    try {
      res = await fetch('/api/alerts/latest', { signal, headers: { Accept: 'application/json' } });
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') throw e;
      throw fail(0, '/api/alerts/latest: no answer.');
    }
    if (res.status === 204) return null;
    if (!res.ok) throw fail(res.status, `${res.status} ${res.statusText || 'Error'} on /api/alerts/latest.`);
    if (!(res.headers.get('Content-Type') ?? '').includes('json')) return null;
    return (await res.json()) as AlertsLatest;
  },

  /** Which of these tiles the server has on disk (the "not cached here" note). */
  tilesMissing: (req: TilesMissingRequest, signal?: AbortSignal) => getJson<TilesMissing>('/api/tiles/missing', signal, req),

  /** POST /api/export → zip. The file name comes from Content-Disposition when the server sends one. */
  async exportZip(req: ExportRequest): Promise<{ blob: Blob; filename: string | null }> {
    let res: Response;
    try {
      res = await fetch('/api/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/zip' },
        body: JSON.stringify(req),
      });
    } catch (e) {
      throw fail(0, `POST /api/export: no answer (${e instanceof Error ? e.message : String(e)}). Is \`archa serve\` running?`);
    }
    if (!res.ok) throw await exportFailure(res);
    const cd = res.headers.get('Content-Disposition') ?? '';
    const m = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(cd);
    let filename: string | null = null;
    if (m) {
      try {
        filename = decodeURIComponent(m[1]);
      } catch {
        filename = m[1]; // a literal % in the name is not an escape
      }
    }
    return { blob: await res.blob(), filename };
  },
};

export const queryKeys = {
  meta: ['meta'] as const,
  patches: ['patches'] as const,
  patch: (id: string | null) => ['patch', id] as const,
  stats: ['stats'] as const,
  validation: ['validation'] as const,
};

// Run outputs are static files (main.tsx: staleTime Infinity). Validation changes when the team scores new labels,
// so its screen re-reads it when opened after a minute, like the people's tally beside it (pagesApi.ts).
export const useMeta = () =>
  useQuery({ queryKey: queryKeys.meta, queryFn: ({ signal }) => api.meta(signal), retry: retryOnce });
export const usePatches = () =>
  useQuery({ queryKey: queryKeys.patches, queryFn: ({ signal }) => api.patches(signal), retry: retryOnce });
export const useStats = () =>
  useQuery({ queryKey: queryKeys.stats, queryFn: ({ signal }) => api.stats(signal), retry: retryOnce });
export const useValidation = () =>
  useQuery({
    queryKey: queryKeys.validation,
    queryFn: ({ signal }) => api.validation(signal),
    retry: retryOnce,
    staleTime: 60_000,
  });
export const usePatchDetail = (id: string | null) =>
  useQuery({
    queryKey: queryKeys.patch(id),
    queryFn: ({ signal }) => api.patch(id as string, signal),
    enabled: id !== null && id !== '',
    retry: retryOnce,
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

/** An error's message. For an ApiError that is already the sentence for people; its technical text is `.detail`. */
export function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  return typeof e === 'string' ? e : 'Something went wrong';
}

/** The sentence people see for any error (screens, toasts and tooltips). */
export function plainError(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  // A plain Error made by this app already carries a sentence for people (the validation blocks' render error);
  // TypeError, SyntaxError and the like carry engine text, so they get the generic sentence.
  if (e instanceof Error && Object.getPrototypeOf(e) === Error.prototype) return e.message;
  return 'Something went wrong. Try again.';
}
