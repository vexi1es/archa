import { useQuery } from '@tanstack/react-query'
import type { ExportRequest, Meta, PatchCollection, PatchDetail, Stats, Validation } from './types'

async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url)
  if (!r.ok) throw new Error(`${url}: ${r.status}`)
  return (await r.json()) as T
}

export const useMeta = () => useQuery({ queryKey: ['meta'], queryFn: () => getJson<Meta>('/api/meta'), staleTime: Infinity })
export const usePatches = () =>
  useQuery({ queryKey: ['patches'], queryFn: () => getJson<PatchCollection>('/api/patches'), staleTime: Infinity })
export const usePatch = (id: string | null) =>
  useQuery({
    queryKey: ['patch', id],
    queryFn: () => getJson<PatchDetail>(`/api/patches/${encodeURIComponent(id ?? '')}`),
    enabled: !!id,
    staleTime: Infinity,
  })
export const useStats = () => useQuery({ queryKey: ['stats'], queryFn: () => getJson<Stats>('/api/stats'), staleTime: Infinity })
export const useValidation = () =>
  useQuery({ queryKey: ['validation'], queryFn: () => getJson<Validation>('/api/validation'), staleTime: Infinity })

/** POST /api/export, then save the zip the server names in Content-Disposition. */
export async function downloadExport(req: ExportRequest): Promise<void> {
  const r = await fetch('/api/export', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(req) })
  if (!r.ok) {
    const detail = await r.json().catch(() => ({ detail: `Export failed (${r.status})` }))
    throw new Error(typeof detail.detail === 'string' ? detail.detail : `Export failed (${r.status})`)
  }
  const blob = await r.blob()
  const cd = r.headers.get('Content-Disposition') ?? ''
  const name = /filename="([^"]+)"/.exec(cd)?.[1] ?? 'archa_export.zip'
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  URL.revokeObjectURL(url)
}
