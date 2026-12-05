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

export const api = {
  health: (signal?: AbortSignal) => getJson<{ ok: boolean }>('/api/health', signal),
  meta: (signal?: AbortSignal) => getJson<Meta>('/api/meta', signal),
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
    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).slice(0, 300);
      throw new ApiError(res.status, `Export failed (${res.status})${detail ? `: ${detail}` : ''}`);
    }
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
