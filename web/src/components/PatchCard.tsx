// Patch card (FRONTEND_BRIEF §3.2). Top to bottom: header (ID, area, year and window, persistence),
// priority, presumed cause with the checks, before/after snapshots, NDVI and NBR by year, place,
// Hansen, actions. The field-check caption stays pinned under the scrolling body.
// Everything except the checklist and the series renders at once from /api/patches (already loaded
// for the map); those two wait for GET /api/patches/{id} and show their own loading and error states.
// Contract: <PatchCard id onClose nav? /> fills its parent (h-full). `nav` adds Previous / Next through the
// Loss sites order; Back (and Esc) close the card.
import { useLayoutEffect, useMemo, useRef, type KeyboardEvent, type Ref } from 'react';
import { motion, useAnimate } from 'motion/react';
import { ArrowLeft, ChevronLeft, ChevronRight } from 'lucide-react';
import { ApiError, usePatchDetail, usePatches } from '@/api/client';
import type { PatchFeature, PatchProps } from '@/api/types';
import { CardActions } from '@/components/card/CardActions';
import { Persistence, Section } from '@/components/card/parts';
import { AiEvidenceSection, CauseSection, GroundSection, HansenSection, PrioritySection, WithDetail } from '@/components/card/sections';
import { OneLine } from '@/components/OneLine';
import { lazy, Suspense } from 'react';
// uPlot loads with the first card, not with the app
const SeriesChart = lazy(() => import('@/components/SeriesChart').then((m) => ({ default: m.SeriesChart })));
import { EmptyState, ErrorState, LoadingState } from '@/components/States';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { formatArea, formatYearWindow } from '@/lib/format';
import { polygonCentroid, type AreaGeometry } from '@/lib/geo';
import { DUR, EASE_OUT } from '@/lib/motion';
import { SnapshotPair } from '@/map/SnapshotPair';
import { useView } from '@/map/viewStore';
import { Columns2 } from 'lucide-react';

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

export interface CardNav {
  /** position of this patch in the Loss sites order, 0-based */
  index: number;
  total: number;
  onPrev?: () => void;
  onNext?: () => void;
}

export function PatchCard({
  id,
  onClose,
  nav,
  sharedId,
}: {
  id: string;
  onClose: () => void;
  nav?: CardNav;
  /** the site the card was opened on: its id pill and area travel in from the list row (shared element) */
  sharedId?: string | null;
}) {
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
    <article data-tour="card" aria-label={`Patch ${id}`} onKeyDown={onKeyDown} className="flex h-full min-h-0 flex-col bg-paper text-ink">
      <CardHeader id={id} p={p} loading={status === 'loading'} onClose={onClose} metaRef={metaRef} nav={nav} shared={sharedId === id} />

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
              <CauseSection p={p} flags={flags} detail={detail} />
              <AiEvidenceSection p={p} />
              <GroundSection p={p} centre={centre} />
              <PrioritySection p={p} />
              <Section title="Before and after" aside={<SwipeButton />} tour="card-before-after">
                {isArea(feature.geometry) ? (
                  <SnapshotPair geometry={feature.geometry} patchId={id} />
                ) : (
                  <EmptyState title="No outline" reason="This patch has no polygon to show." />
                )}
              </Section>
              <Section title="NDVI and NBR by year" tour="card-series">
                {/* holds the chart's height while the series loads, so the sections below do not jump */}
                <div className="min-h-[178px]">
                  <WithDetail q={detail} what="series" rows={4}>
                    {(d) => (
                      <Suspense fallback={<LoadingState label="Loading the chart" rows={4} />}>
                        <SeriesChart
                          series={d.series}
                          breakYear={Number.isFinite(d.break_year) ? d.break_year : Number.isFinite(p.year) ? p.year : null}
                        />
                      </Suspense>
                    )}
                  </WithDetail>
                </div>
              </Section>
              <HansenSection p={p} />
              <CardActions feature={feature} centre={centre} />
            </>
          ) : null}
        </div>
      </div>

      <footer data-tour="card-check" className="shrink-0 border-t bg-sage/55 px-4 py-2.5">
        <p className="line text-[12px] leading-5" title={`${CAPTION_LEAD} ${CAPTION_CHECK}`}>
          <span className="text-ink-2">{CAPTION_LEAD}</span> <span className="font-bold text-forest">{CAPTION_CHECK}</span>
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
  nav,
  shared,
}: {
  shared?: boolean;
  id: string;
  p: PatchProps | null;
  loading: boolean;
  onClose: () => void;
  metaRef: Ref<HTMLDivElement>;
  nav?: CardNav;
}) {
  return (
    <header data-tour="card-header" className="shrink-0 border-b px-4 pt-2.5 pb-3">
      <div className="flex h-8 items-center gap-1">
        <Button
          variant="ghost"
          onClick={onClose}
          data-card-back=""
          aria-label="Back to the sites (Esc)"
          className="-ml-2 h-8 gap-1.5 rounded-full px-2.5 text-[13px] font-semibold text-ink-2 hover:bg-sage hover:text-ink"
        >
          <ArrowLeft aria-hidden />
          Sites
        </Button>
        {nav ? (
          <div className="ml-auto flex items-center gap-0.5">
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={nav.onPrev}
              disabled={!nav.onPrev}
              aria-label="Previous patch"
              className="rounded-full text-ink-2 hover:bg-sage hover:text-ink"
            >
              <ChevronLeft aria-hidden />
            </Button>
            <span className="num min-w-[64px] text-center text-[12px] text-ink-3" aria-label={`Patch ${nav.index + 1} of ${nav.total}`}>
              {nav.index + 1} / {nav.total}
            </span>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={nav.onNext}
              disabled={!nav.onNext}
              aria-label="Next patch"
              className="rounded-full text-ink-2 hover:bg-sage hover:text-ink"
            >
              <ChevronRight aria-hidden />
            </Button>
          </div>
        ) : null}
      </div>
      <div className="mt-2 flex min-w-0 items-center gap-2.5">
        <motion.h2
          layoutId={shared ? `site-id-${id}` : undefined}
          transition={{ duration: 0.3, ease: EASE_OUT }}
          className="num line min-w-0 rounded-full bg-ink px-3 py-1 text-[14px] leading-5 font-semibold tracking-[0.02em] text-ivory"
        >
          {id}
        </motion.h2>
        {p ? <Persistence value={p.persistence} /> : null}
      </div>
      <div ref={metaRef} className="mt-2 flex h-5 min-w-0 items-center gap-2 text-[13px] leading-5">
        {p ? (
          <>
            <motion.span
              layoutId={shared ? `site-area-${id}` : undefined}
              transition={{ duration: 0.3, ease: EASE_OUT }}
              className="num shrink-0 font-semibold text-forest"
            >
              {formatArea(p.area)}
            </motion.span>
            <span className="text-ink-3" aria-hidden>
              ·
            </span>
            <OneLine text={`lost in ${p.year} · ${formatYearWindow(p.year_window)}`} className="min-w-0 flex-1 text-ink-2 tabular-nums" />
          </>
        ) : loading ? (
          <Skeleton className="h-3 w-44 rounded-md bg-ink/[0.06]" />
        ) : null}
      </div>
    </header>
  );
}

/** Opens the big before/after swipe on the main map. */
function SwipeButton() {
  const on = useView((s) => s.compare !== null);
  const setCompare = useView((s) => s.setCompare);
  return (
    <button
      type="button"
      onClick={() => setCompare(on ? null : 0.5)}
      aria-pressed={on}
      className={
        'flex h-6 items-center gap-1 rounded-full px-2 text-[12px] font-semibold transition-colors ' +
        (on ? 'bg-signal text-ink' : 'text-forest hover:bg-sage')
      }
    >
      <Columns2 className="size-3.5" aria-hidden />
      {on ? 'Swipe on' : 'Swipe on the map'}
    </button>
  );
}
