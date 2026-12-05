// Patch card (FRONTEND_BRIEF §3.2). Top to bottom: header (ID, area, year and window, persistence),
// before/after snapshots (first, by the team's choice D-1: the strongest evidence, in view without scrolling),
// "In plain words", presumed cause with the checks, AI evidence, priority, NDVI and NBR by year, on the ground,
// Hansen, actions. The field-check caption stays pinned under the scrolling body.
// Opening is staged so the entrance and the map flight stay smooth (audit F-05): at the click only the header,
// the snapshot placeholder, plain words, cause, AI evidence and priority mount; the two snapshot maps mount once
// the card is in and the flight has ended, and the checks, the chart and the sections below the fold one frame
// later.
// The checklist and the series come from GET /api/patches/{id}; the rest from /api/patches (already loaded).
// Contract: <PatchCard id onClose nav? sharedId? /> fills its parent (h-full). `nav` adds Previous / Next
// through the Loss sites order; Back (and Esc) close the card.
import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type Ref,
} from 'react';
import { motion, useAnimate, useReducedMotion } from 'motion/react';
import { ArrowLeft, ChevronLeft, ChevronRight, Columns2 } from 'lucide-react';
import { ApiError, usePatchDetail, usePatches } from '@/api/client';
import type { PatchFeature, PatchProps } from '@/api/types';
import { CardActions } from '@/components/card/CardActions';
import { Persistence, Section } from '@/components/card/parts';
import { PlainWords } from '@/components/card/PlainWords';
import {
  AiEvidenceSection,
  CauseSection,
  GroundSection,
  HansenSection,
  PrioritySection,
  WithDetail,
  type DetailQuery,
} from '@/components/card/sections';
import { OneLine } from '@/components/OneLine';
import { EmptyState, ErrorState, LoadingState } from '@/components/States';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { formatArea, formatYearWindow } from '@/lib/format';
import { polygonCentroid, type AreaGeometry } from '@/lib/geo';
import { DUR, EASE_OUT, prefersReducedMotion } from '@/lib/motion';
import { afterFreshFrame } from '@/lib/utils';
import { useMapInstance } from '@/map/mapRef';
import { SnapshotPair, SnapshotSkeleton } from '@/map/SnapshotPair';
import { useView } from '@/map/viewStore';

// uPlot loads with the first card, not with the app
const SeriesChart = lazy(() => import('@/components/SeriesChart').then((m) => ({ default: m.SeriesChart })));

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

/** Longest wait for the main map's flight to end before the heavy parts mount anyway. */
const FLIGHT_WAIT_MS = 1200;

/**
 * True once the card has come in and the main map's flight has ended (at most ~1.5 s after opening).
 * The snapshot pair (two WebGL maps) and the uPlot chart mount only then: building them at the click froze
 * the page for ~0.4 s, so neither the card's entrance nor the flight was seen. Once true it stays true for this
 * card, so Previous / Next keep the maps.
 */
function useAfterFlight(): boolean {
  const map = useMapInstance();
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (ready) return;
    let done = false;
    const go = () => {
      if (!done) {
        done = true;
        setReady(true);
      }
    };
    const timers: number[] = [];
    const check = () => {
      if (map?.isMoving()) {
        map.once('moveend', go);
        timers.push(window.setTimeout(go, FLIGHT_WAIT_MS));
      } else go();
    };
    timers.push(window.setTimeout(check, prefersReducedMotion() ? 0 : Math.round(DUR.sheet * 1000) + 60));
    return () => {
      done = true;
      timers.forEach((t) => window.clearTimeout(t));
      map?.off('moveend', go);
    };
  }, [map, ready]);
  return ready;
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
  // Two steps after the flight: first the snapshot maps (the evidence, at the top), then on the next frame
  // that starts on time the checks, the chart and the sections below, so each step is a shorter task.
  const heavy = useAfterFlight();
  const [rest, setRest] = useState(false);
  useEffect(() => (heavy && !rest ? afterFreshFrame(() => setRest(true)) : undefined), [heavy, rest]);

  // The query hands out a new result object on every render; this view only changes with what the sections
  // read, so the memoised sections skip the panel's extra re-renders.
  const detailView = useMemo<DetailQuery>(
    () => ({
      data: detail.data,
      isPending: detail.isPending,
      isError: detail.isError,
      error: detail.error,
      refetch: detail.refetch,
    }),
    [detail.data, detail.isPending, detail.isError, detail.error, detail.refetch],
  );

  const status: 'ready' | 'loading' | 'missing' | 'error' =
    feature && p
      ? 'ready'
      : detail.isPending || patches.isPending
        ? 'loading'
        : patches.isSuccess || (detail.error instanceof ApiError && detail.error.status === 404)
          ? 'missing'
          : 'error';

  // A new patch: back to the top, content fades in. Next brings it in from the right and Previous from the
  // left, so the direction of travel through the list is felt; any other switch rises 6 px. Reduced motion:
  // fade only (MotionConfig does not reach this imperative animate()). Nothing is re-keyed, so the snapshot
  // maps survive the switch.
  const [scope, animate] = useAnimate<HTMLDivElement>();
  const reduce = useReducedMotion();
  const metaRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const shownId = useRef(id);
  const dirRef = useRef<-1 | 0 | 1>(0);
  const swaps = useRef<{ stop: () => void }[]>([]);
  useLayoutEffect(() => {
    if (shownId.current === id) return;
    shownId.current = id;
    const dir = dirRef.current;
    dirRef.current = 0;
    bodyRef.current?.scrollTo({ top: 0 });
    swaps.current.forEach((a) => a.stop());
    swaps.current = [];
    const body = scope.current;
    const meta = metaRef.current;
    const move = reduce ? {} : dir ? { x: [dir * 12, 0] } : { y: [6, 0] };
    // Held at the first keyframe until a frame that starts on time: a switch blocks the main thread for
    // 0.1–0.3 s (the list, the map flight, this card), and a swap stamped inside that block is over before
    // its first paint, so the new patch would just pop in.
    for (const el of [body, meta]) if (el) el.style.opacity = '0';
    if (body && !reduce) body.style.transform = dir ? `translateX(${dir * 12}px)` : 'translateY(6px)';
    let started = false;
    const cancel = afterFreshFrame(() => {
      started = true;
      const t = { duration: DUR.panel, ease: EASE_OUT };
      if (body) swaps.current.push(animate(body, { opacity: [0, 1], ...move }, t));
      if (meta) swaps.current.push(animate(meta, { opacity: [0, 1] }, t));
    });
    return () => {
      cancel();
      // a newer switch (or closing) came first: never leave the content hidden
      if (!started) for (const el of [body, meta]) if (el) Object.assign(el.style, { opacity: '', transform: '' });
    };
  }, [id, animate, scope, reduce]);

  // The panel passes new closures on every render (and re-renders once more from its own effects at the
  // click). The header gets stable callbacks that call the latest ones, so its memo holds. Prev / Next also
  // record their direction for the swap above.
  const latest = useRef({ onClose, nav });
  useLayoutEffect(() => {
    latest.current = { onClose, nav };
  });
  const close = useCallback(() => latest.current.onClose(), []);
  const prev = useCallback(() => {
    dirRef.current = -1;
    latest.current.nav?.onPrev?.();
  }, []);
  const next = useCallback(() => {
    dirRef.current = 1;
    latest.current.nav?.onNext?.();
  }, []);
  const hasNav = !!nav;
  const navIndex = nav?.index ?? 0;
  const navTotal = nav?.total ?? 0;
  const canPrev = !!nav?.onPrev;
  const canNext = !!nav?.onNext;
  const headerNav = useMemo<CardNav | undefined>(
    () =>
      hasNav
        ? { index: navIndex, total: navTotal, onPrev: canPrev ? prev : undefined, onNext: canNext ? next : undefined }
        : undefined,
    [hasNav, navIndex, navTotal, canPrev, canNext, prev, next],
  );

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    // Radix layers (tooltips) handle their own Escape first and mark it as handled.
    if (e.key === 'Escape' && !e.defaultPrevented) {
      e.stopPropagation();
      onClose();
    }
  };

  return (
    <article data-tour="card" aria-label={`Patch ${id}`} onKeyDown={onKeyDown} className="flex h-full min-h-0 flex-col bg-paper text-ink">
      <CardHeader id={id} p={p} loading={status === 'loading'} onClose={close} metaRef={metaRef} nav={headerNav} shared={sharedId === id} />

      {/* overflow-x-hidden: the 12 px sideways swap must not flash a horizontal scrollbar */}
      <div ref={bodyRef} className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain">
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
              <Section title="Before and after" aside={<SwipeButton />} tour="card-before-after">
                {!isArea(feature.geometry) ? (
                  <EmptyState title="No outline" reason="This patch has no polygon to show." />
                ) : heavy ? (
                  <SnapshotPair geometry={feature.geometry} patchId={id} />
                ) : (
                  // the same box as the pair, so nothing below moves when the maps arrive
                  <SnapshotSkeleton label="Preparing the snapshots" />
                )}
              </Section>
              {/* cheap text from the list's own fields, so it shows with the first card frame */}
              <PlainWords p={p} />
              {/* until then the checks wait in a skeleton of their size: the detail often lands mid-flight */}
              <CauseSection p={p} detail={detailView} hold={!rest} />
              <AiEvidenceSection p={p} />
              <PrioritySection p={p} />
              <Section title="NDVI and NBR by year" tour="card-series">
                {/* holds the chart's height while the series loads, so the sections below do not jump */}
                <div className="min-h-[178px]">
                  {rest ? (
                    <WithDetail q={detailView} what="series" rows={4}>
                      {(d) => (
                        <Suspense
                          fallback={<Skeleton role="status" aria-label="Loading the chart" className="h-[178px] w-full rounded-xl bg-sage-2/60" />}
                        >
                          <SeriesChart
                            series={d.series}
                            breakYear={Number.isFinite(d.break_year) ? d.break_year : Number.isFinite(p.year) ? p.year : null}
                          />
                        </Suspense>
                      )}
                    </WithDetail>
                  ) : (
                    <Skeleton role="status" aria-label="Preparing the chart" className="h-[178px] w-full rounded-xl bg-sage-2/60" />
                  )}
                </div>
              </Section>
              {/* below the fold even at 1920×1080: these mount just after the pictures, after the flight */}
              {rest ? (
                <>
                  <GroundSection p={p} centre={centre} />
                  <HansenSection p={p} />
                  <CardActions feature={feature} centre={centre} />
                </>
              ) : null}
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

/** Memoised: the detail query settling re-renders the card, not its header. */
const CardHeader = memo(function CardHeader({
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
          className="-ml-2 h-8 gap-1.5 rounded-full px-2.5 text-[13.5px] font-semibold text-ink-2 hover:bg-sage hover:text-ink"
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
          className="num line min-w-0 rounded-full bg-ink px-3 py-1 text-[13.5px] leading-5 font-semibold tracking-[0.02em] text-ivory"
        >
          {id}
        </motion.h2>
        {p ? <Persistence value={p.persistence} /> : null}
      </div>
      <div ref={metaRef} className="mt-2 flex h-5 min-w-0 items-center gap-2 text-[13.5px] leading-5">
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
});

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
