// UI state shared by the map, panels, card and export dialog (Zustand).
// Filters here are the single source for the map, the Loss sites list, the summary AND the export:
// what you see counted is what gets exported.
import { create } from 'zustand';
import type * as GeoJSON from 'geojson';
import type { Cause, ExportArea } from '@/api/types';
import { CAUSE_ORDER, type Period } from '@/lib/select';

export type ColorBy = 'year' | 'cause';
/** Where a selection came from: the map only flies when the list/card asked for it. */
export type SelectSource = 'list' | 'map' | 'card';

export interface UiState {
  period: Period;
  causes: Cause[];
  /** null = whole study area (both districts) */
  area: ExportArea | null;

  selectedId: string | null;
  selectSource: SelectSource | null;
  hoveredId: string | null;
  /** Bumped to ask the map to frame a patch again (card "Zoom" button). */
  focus: { id: string; n: number } | null;

  colorBy: ColorBy;
  showPatches: boolean;
  /** meta.layers id of the background, e.g. "truecolor_2025"; null = pick the default */
  basemap: string | null;
  /** meta.layers id -> visible */
  overlays: Record<string, boolean>;
  /** meta.layers id -> overlay opacity 0–1 (missing = the layer kind's default) */
  opacity: Record<string, number>;

  /** terra-draw polygon mode is active */
  drawing: boolean;
  /** drawing was started from the export dialog: reopen it when the polygon is done */
  drawReturnToExport: boolean;
  exportOpen: boolean;
  /** years from meta applied once */
  initialised: boolean;

  init(lossYears: number[]): void;
  setPeriod(p: Period): void;
  setCauses(c: Cause[]): void;
  toggleCause(c: Cause): void;
  setArea(a: ExportArea | null): void;
  select(id: string | null, source?: SelectSource): void;
  hover(id: string | null): void;
  focusPatch(id: string): void;
  setColorBy(c: ColorBy): void;
  setShowPatches(on: boolean): void;
  setBasemap(id: string): void;
  setOverlay(id: string, on: boolean): void;
  setOpacity(id: string, value: number): void;
  /** Map tabs: show this one overlay (null = only the true-colour background). */
  setOverlayOnly(id: string | null): void;
  /** Enter polygon drawing (closes the export dialog; reopens it after when asked). */
  startDrawing(returnToExport?: boolean): void;
  /** Leave drawing. A polygon becomes the area; null means cancelled (area unchanged). */
  finishDrawing(geometry: GeoJSON.Polygon | null): void;
  setExportOpen(open: boolean): void;
  resetFilters(lossYears: number[]): void;
}

const fullPeriod = (years: number[]): Period =>
  years.length ? { from: Math.min(...years), to: Math.max(...years) } : { from: 2019, to: 2025 };

export const useUi = create<UiState>()((set, get) => ({
  period: { from: 2019, to: 2025 },
  causes: [...CAUSE_ORDER],
  area: null,
  selectedId: null,
  selectSource: null,
  hoveredId: null,
  focus: null,
  colorBy: 'year',
  showPatches: true,
  basemap: null,
  overlays: {},
  opacity: {},
  drawing: false,
  drawReturnToExport: false,
  exportOpen: false,
  initialised: false,

  init: (years) => {
    if (get().initialised) return;
    set({ period: fullPeriod(years), initialised: true });
  },
  setPeriod: (period) => set({ period }),
  setCauses: (causes) => set({ causes: CAUSE_ORDER.filter((c) => causes.includes(c)) }),
  toggleCause: (c) => {
    const has = get().causes.includes(c);
    set({ causes: CAUSE_ORDER.filter((x) => (x === c ? !has : get().causes.includes(x))) });
  },
  setArea: (area) => set({ area }),
  select: (selectedId, source = 'list') => set({ selectedId, selectSource: selectedId ? source : null }),
  hover: (hoveredId) => {
    if (get().hoveredId !== hoveredId) set({ hoveredId });
  },
  focusPatch: (id) => set((s) => ({ selectedId: id, selectSource: 'card', focus: { id, n: (s.focus?.n ?? 0) + 1 } })),
  setColorBy: (colorBy) => set({ colorBy }),
  setShowPatches: (showPatches) => set({ showPatches }),
  setBasemap: (basemap) => set({ basemap }),
  setOverlay: (id, on) => set((s) => ({ overlays: { ...s.overlays, [id]: on } })),
  setOpacity: (id, value) => set((s) => ({ opacity: { ...s.opacity, [id]: value } })),
  setOverlayOnly: (id) => set({ overlays: id ? { [id]: true } : {} }),
  startDrawing: (returnToExport = false) =>
    set({ drawing: true, drawReturnToExport: returnToExport, exportOpen: false }),
  finishDrawing: (geometry) => {
    const reopen = get().drawReturnToExport;
    set({
      drawing: false,
      drawReturnToExport: false,
      ...(geometry ? { area: { type: 'polygon' as const, geometry } } : {}),
      exportOpen: reopen,
    });
  },
  // Opening the export dialog ends any drawing in progress (the polygon would be lost behind the dialog).
  setExportOpen: (exportOpen) =>
    set(exportOpen ? { exportOpen, drawing: false, drawReturnToExport: false } : { exportOpen }),
  resetFilters: (years) => set({ period: fullPeriod(years), causes: [...CAUSE_ORDER], area: null }),
}));
