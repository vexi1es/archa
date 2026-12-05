import { create } from 'zustand'
import type { Polygon } from 'geojson'
import type { Cause } from './api/types'

export type View = 'map' | 'validation' | 'about'
export type ColorBy = 'year' | 'cause'
export type AreaChoice =
  | { type: 'all' }
  | { type: 'district'; name: string }
  | { type: 'protected_area'; name: string }
  | { type: 'polygon'; geometry: Polygon }

interface State {
  view: View
  from: number
  to: number
  causes: Cause[]
  area: AreaChoice
  colorBy: ColorBy
  layers: Record<string, boolean>
  background: 'truecolor_2025' | 'truecolor_2018'
  selectedId: string | null
  drawing: boolean
  setView: (v: View) => void
  setPeriod: (from: number, to: number) => void
  toggleCause: (c: Cause) => void
  setArea: (a: AreaChoice) => void
  setColorBy: (c: ColorBy) => void
  toggleLayer: (id: string) => void
  setBackground: (b: 'truecolor_2025' | 'truecolor_2018') => void
  select: (id: string | null) => void
  setDrawing: (d: boolean) => void
}

const viewFromHash = (): View => {
  const h = window.location.hash.replace('#/', '')
  return h === 'validation' || h === 'about' ? h : 'map'
}

export const useStore = create<State>((set) => ({
  view: viewFromHash(),
  from: 2019,
  to: 2025,
  causes: ['logging', 'fire', 'natural_degradation'],
  area: { type: 'all' },
  colorBy: 'year',
  layers: { forest_2018: false, forest_2025: false, dndvi_2018_2025: false, loss_v3: false, loss_improved: false, loss_2018_2025: false, hansen_loss: false },
  background: 'truecolor_2025',
  selectedId: null,
  drawing: false,
  setView: (view) => {
    window.location.hash = `#/${view}`
    set({ view })
  },
  setPeriod: (from, to) => set({ from: Math.min(from, to), to: Math.max(from, to) }),
  toggleCause: (c) =>
    set((s) => ({ causes: s.causes.includes(c) ? s.causes.filter((x) => x !== c) : [...s.causes, c] })),
  setArea: (area) => set({ area }),
  setColorBy: (colorBy) => set({ colorBy }),
  toggleLayer: (id) => set((s) => ({ layers: { ...s.layers, [id]: !s.layers[id] } })),
  setBackground: (background) => set({ background }),
  select: (selectedId) => set({ selectedId }),
  setDrawing: (drawing) => set({ drawing }),
}))

window.addEventListener('hashchange', () => useStore.setState({ view: viewFromHash() }))
