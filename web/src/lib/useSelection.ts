// The current selection: patches that pass the filters (area, period, causes), sorted for inspection.
// Map, Loss sites list, summary and export counter all read this one hook.
// Area and causes are applied first (the geometry test is the slow part); the period is a cheap
// second pass, so dragging the period slider never re-runs the intersections.
import { useMemo } from 'react';
import { useMeta, usePatches } from '@/api/client';
import type { PatchFeature } from '@/api/types';
import { byArea, selectPatches, summarize, type SelectionSummary } from '@/lib/select';
import { useUi } from '@/store/ui';

export const DEFAULT_LOSS_YEARS: readonly number[] = [2019, 2020, 2021, 2022, 2023, 2024, 2025];
const ALL_YEARS = { from: -Infinity, to: Infinity };

export interface SelectionResult {
  /** area + period + causes, sorted by priority; empty while loading */
  features: PatchFeature[];
  summary: SelectionSummary;
  /** area + causes for every loss year, ignoring the period (the map draws these and fades the period in) */
  inArea: PatchFeature[];
  /** area + causes for every loss year, ignoring the period (year bars) */
  byYearAllPeriods: SelectionSummary['byYear'];
  /** the chosen named area is not in meta (e.g. renamed protected area) */
  areaMissing: boolean;
  /** all patches, unfiltered */
  all: PatchFeature[];
  isLoading: boolean;
  error: unknown;
  refetch: () => void;
}

export function useSelection(): SelectionResult {
  const meta = useMeta();
  const patches = usePatches();
  const period = useUi((s) => s.period);
  const causes = useUi((s) => s.causes);
  const area = useUi((s) => s.area);
  const years = meta.data?.years.loss ?? DEFAULT_LOSS_YEARS;

  const base = useMemo(() => {
    const all = patches.data?.features ?? [];
    if (!meta.data || !patches.data) return { all, inArea: [] as PatchFeature[], areaMissing: false };
    const sel = selectPatches(all, { area, period: ALL_YEARS, causes }, meta.data);
    if (!sel) return { all, inArea: [] as PatchFeature[], areaMissing: true };
    sel.sort(byArea);
    return { all, inArea: sel, areaMissing: false };
  }, [meta.data, patches.data, area, causes]);

  const byYearAllPeriods = useMemo(() => summarize(base.inArea, years).byYear, [base, years]);

  const derived = useMemo(() => {
    const features = base.inArea.filter((f) => f.properties.year >= period.from && f.properties.year <= period.to);
    return { features, summary: summarize(features, years) };
  }, [base, period, years]);

  return {
    ...derived,
    byYearAllPeriods,
    inArea: base.inArea,
    areaMissing: base.areaMissing,
    all: base.all,
    isLoading: meta.isLoading || patches.isLoading,
    error: meta.error ?? patches.error ?? null,
    refetch: () => {
      void meta.refetch();
      void patches.refetch();
    },
  };
}
