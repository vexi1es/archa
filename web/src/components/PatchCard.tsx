// Patch card (FRONTEND_BRIEF §3.2). Top to bottom: header (ID, area, year and window, persistence),
// priority, presumed cause with the checks, before/after snapshots, NDVI and NBR by year, place,
// Hansen, actions. The field-check caption stays pinned under the scrolling body.
// Everything except the checklist and the series renders at once from /api/patches (already loaded
// for the map); those two wait for GET /api/patches/{id} and show their own loading and error states.
// Contract: <PatchCard id onClose /> fills its parent (h-full).
import { useLayoutEffect, useMemo, useRef, type KeyboardEvent, type Ref } from 'react';
import { useAnimate } from 'motion/react';
import { X } from 'lucide-react';
import { ApiError, usePatchDetail, usePatches } from '@/api/client';
import type { PatchFeature, PatchProps } from '@/api/types';
import { CardActions } from '@/components/card/CardActions';
import { Persistence, Section } from '@/components/card/parts';
import { CauseSection, HansenSection, PlaceSection, PrioritySection, WithDetail } from '@/components/card/sections';
import { OneLine } from '@/components/OneLine';
import { SeriesChart } from '@/components/SeriesChart';
import { EmptyState, ErrorState, LoadingState } from '@/components/States';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { formatArea, formatYearWindow } from '@/lib/format';
import { polygonCentroid, type AreaGeometry } from '@/lib/geo';
import { DUR, EASE_OUT } from '@/lib/motion';
import { SnapshotPair } from '@/map/SnapshotPair';

const CAPTION_LEAD = 'Presumed from satellite evidence.';
const CAPTION_CHECK = 'Requires field check.';

function isArea(g: PatchFeature['geometry'] | null | undefined): g is AreaGeometry {
  return !!g && (g.type === 'Polygon' || g.type === 'MultiPolygon') && Array.isArray(g.coordinates) && g.coordinates.length > 0;
}

/** Centre of the outline [lon, lat]; null for a broken geometry (the card must not crash on it). */
function centreOf(f: PatchFeature | null): [number, number] | null {
  if (!f || !isArea(f.geometry)) return null;
  try {
    const c = polygonCentroid(f.geometry);
    return Number.isFinite(c[0]) && Number.isFinite(c[1]) ? c : null;
  } catch {
    return null;
  }
}

export function PatchCard({ id, onClose }: { id: string; onClose: () => void }) {
  const patches = usePatches(); // the same data as useSelection().all, without re-running the selection
  const detail = usePatchDetail(id);

  const listFeature = useMemo(
    () => patches.data?.features.find((f) => f.properties?.id === id) ?? null,
    [patches.data, id],
  );
  const feature = listFeature ?? detail.data?.feature ?? null;
  const p = feature?.properties ?? null;
  const centre = useMemo(() => centreOf(feature), [feature]);
  // P2 field: may be missing in either source
  const rawFlags: unknown = detail.data?.feature?.properties?.flags ?? p?.flags;
  const flags = Array.isArray(rawFlags) ? rawFlags.filter((f): f is string => typeof f === 'string' && !!f.trim()) : [];

  const status: 'ready' | 'loading' | 'missing' | 'error' =
    feature && p
      ? 'ready'
      : detail.isPending || patches.isPending
        ? 'loading'
        : patches.isSuccess || (detail.error instanceof ApiError && detail.error.status === 404)
          ? 'missing'
          : 'error';

  // A new patch: back to the top, content fades and slides in (reduced motion: MotionConfig drops the slide).
  // Nothing is re-keyed, so the snapshot maps survive the switch.
  const [scope, animate] = useAnimate<HTMLDivElement>();
  const metaRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const shownId = useRef(id);
  useLayoutEffect(() => {
    if (shownId.current === id) return;
    shownId.current = id;
    bodyRef.current?.scrollTo({ top: 0 });
    const t = { duration: DUR.panel, ease: EASE_OUT };
    if (scope.current) animate(scope.current, { opacity: [0, 1], y: [6, 0] }, t);
    if (metaRef.current) animate(metaRef.current, { opacity: [0, 1] }, t);
  }, [id, animate, scope]);

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    // Radix layers (tooltips) handle their own Escape first and mark it as handled.
    if (e.key === 'Escape' && !e.defaultPrevented) {
      e.stopPropagation();
      onClose();
    }
  };

  return (
    <article aria-label={`Patch ${id}`} onKeyDown={onKeyDown} className="flex h-full min-h-0 flex-col bg-panel text-ivory">
      <CardHeader id={id} p={p} loading={status === 'loading'} onClose={onClose} metaRef={metaRef} />

      <div ref={bodyRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div ref={scope} className="px-4 pb-5">
          {status === 'loading' ? <LoadingState label="Loading the patch" rows={6} className="pt-4" /> : null}
          {status === 'missing' ? (
            <EmptyState
              title="This patch is not in the current data"
              reason="Pick another one in Loss sites or on the map."
              className="pt-4"
            />
          ) : null}
          {status === 'error' ? (
            <ErrorState
              error={detail.error ?? patches.error}
              title="Couldn't load this patch"
              onRetry={() => {
                void patches.refetch();
                void detail.refetch();
              }}
              className="pt-4"
            />
          ) : null}

          {status === 'ready' && feature && p ? (
            <>
              <PrioritySection p={p} />
              <CauseSection p={p} flags={flags} detail={detail} />
              <Section title="Before and after">
                {isArea(feature.geometry) ? (
                  <SnapshotPair geometry={feature.geometry} patchId={id} />
                ) : (
                  <EmptyState title="No outline" reason="This patch has no polygon to show." />
                )}
              </Section>
              <Section title="NDVI and NBR by year">
                {/* holds the chart's height while the series loads, so the sections below do not jump */}
                <div className="min-h-[178px]">
                  <WithDetail q={detail} what="series" rows={4}>
                    {(d) => (
                      <SeriesChart
                        series={d.series}
                        breakYear={Number.isFinite(d.break_year) ? d.break_year : Number.isFinite(p.year) ? p.year : null}
                      />
                    )}
                  </WithDetail>
                </div>
              </Section>
              <PlaceSection p={p} centre={centre} />
              <HansenSection p={p} />
              <CardActions feature={feature} centre={centre} />
            </>
          ) : null}
        </div>
      </div>

      <footer className="shrink-0 border-t px-4 py-2">
        <p className="line text-xs leading-5" title={`${CAPTION_LEAD} ${CAPTION_CHECK}`}>
          <span className="text-satellite">{CAPTION_LEAD}</span> <span className="font-semibold text-ivory">{CAPTION_CHECK}</span>
        </p>
      </footer>
    </article>
  );
}

function CardHeader({
  id,
  p,
  loading,
  onClose,
  metaRef,
}: {
  id: string;
  p: PatchProps | null;
  loading: boolean;
  onClose: () => void;
  metaRef: Ref<HTMLDivElement>;
}) {
  return (
    <header className="shrink-0 border-b px-4 pt-2.5 pb-2">
      <div className="flex h-7 items-center gap-2.5">
        <h2 className="num line min-w-0 flex-1 text-[15px] leading-6 font-semibold text-ivory">{id}</h2>
        {p ? <Persistence value={p.persistence} /> : null}
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={onClose}
          aria-label="Close patch card"
          className="-mr-1.5 shrink-0 text-satellite duration-(--duration-hover) hover:text-ivory"
        >
          <X aria-hidden />
        </Button>
      </div>
      <div ref={metaRef} className="flex h-5 min-w-0 items-center gap-3 text-[12.5px] leading-5">
        {p ? (
          <>
            <span className="num shrink-0 font-medium text-ivory">{formatArea(p.area)}</span>
            <OneLine text={`${p.year}, ${formatYearWindow(p.year_window)}`} className="num min-w-0 flex-1 text-satellite" />
          </>
        ) : loading ? (
          <Skeleton className="h-3 w-44 rounded-md bg-ivory/[0.06]" />
        ) : null}
      </div>
    </header>
  );
}
