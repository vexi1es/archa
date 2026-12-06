// Site card (FRONTEND_BRIEF §3.2, SPEC v2 §4 E, DECISIONS 06:55). Top to bottom: header (Back, Zoom, 3D, Prev /
// Next; ID, priority badge, "Still bare"; area, year and window), before/after satellite pictures (first, by the
// team's choice D-1: the strongest evidence, in view without scrolling), "In plain words", priority (score and
// reasons), presumed cause with the checks, greenness and burn index by year, AI evidence (our own rule's evidence
// first, the second opinion after), on the ground, Hansen, actions. The field-check caption stays pinned under the
// scrolling body. On screen the object is a "site" (DECISIONS §1); in code it stays a patch.
// Opening is staged so the entrance and the map flight stay smooth (audit F-05): at the click only the header,
// the picture placeholder, plain words, priority and cause mount; the two snapshot maps mount once the card is
// in and the flight has ended, and the checks, the chart and the sections below the fold (AI evidence on) one
// frame later.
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
import { ArrowLeft, ChevronLeft, ChevronRight, Columns2, Mountain, ZoomIn } from 'lucide-react';
import { ApiError, usePatchDetail, usePatches } from '@/api/client';
import type { PatchFeature, PatchProps } from '@/api/types';
import { CardActions } from '@/components/card/CardActions';
import { Persistence, PriorityBadge, Section } from '@/components/card/parts';
import { PlainWords } from '@/components/card/PlainWords';
import {
  AiEvidenceSection,
  CauseSection,
  GroundSection,
  HansenSection,
  levelOf,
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
import { useUi } from '@/store/ui';

// uPlot loads with the first card, not with the app
const SeriesChart = lazy(() => import('@/components/SeriesChart').then((m) => ({ default: m.SeriesChart })));

// DECISIONS 06:55: "satellite pictures"; "Field check needed." is the one phrase for field checks
const CAPTION_LEAD = 'Presumed from satellite pictures.';
const CAPTION_CHECK = 'Field check needed.';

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
    // at most 3 frames of waiting: on a busy machine a longer wait showed as a blank card between sites
    const cancel = afterFreshFrame(() => {
      started = true;
      const t = { duration: DUR.panel, ease: EASE_OUT };
      if (body) swaps.current.push(animate(body, { opacity: [0, 1], ...move }, t));
      if (meta) swaps.current.push(animate(meta, { opacity: [0, 1] }, t));
    }, 3);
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
    <article data-tour="card" aria-label={`Site ${id}`} onKeyDown={onKeyDown} className="flex h-full min-h-0 flex-col bg-surface text-ink">
      <CardHeader id={id} p={p} loading={status === 'loading'} onClose={close} metaRef={metaRef} nav={headerNav} shared={sharedId === id} />

      {/* overflow-x-hidden: the 12 px sideways swap must not flash a horizontal scrollbar */}
      <div ref={bodyRef} className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain">
        <div ref={scope} className="px-4 pb-5">
          {status === 'loading' ? <LoadingState label="Loading the site" rows={6} className="pt-4" /> : null}
          {status === 'missing' ? (
            <EmptyState
              title="This site is not in the current data"
              reason="Pick another one in the list or on the map."
              className="pt-4"
            />
          ) : null}
          {status === 'error' ? (
            <ErrorState
              error={detail.error ?? patches.error}
              title="Couldn't load this site"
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
                  <EmptyState title="No outline" reason="This site has no outline to show." />
                ) : heavy ? (
                  <SnapshotPair geometry={feature.geometry} patchId={id} />
                ) : (
                  // the same box as the pair, so nothing below moves when the maps arrive
                  <SnapshotSkeleton label="Preparing the pictures" />
                )}
              </Section>
              {/* cheap text from the list's own fields, so it shows with the first card frame */}
              <PlainWords p={p} />
              {/* the inspector decides "go or not" on the priority and its reasons: right after the words (CR-09) */}
              <PrioritySection p={p} />
              {/* until then the checks wait in a skeleton of their size: the detail often lands mid-flight */}
              <CauseSection p={p} detail={detailView} hold={!rest} />
              <Section title="Greenness and burn index by year" tour="card-series">
                {/* holds the chart's height (legend 16 + 8 + plot 160) while the series loads, so nothing below jumps */}
                <div className="min-h-[184px]">
                  {rest ? (
                    <WithDetail q={detailView} what="yearly values" rows={4}>
                      {(d) => (
                        <Suspense
                          fallback={<Skeleton role="status" aria-label="Loading the chart" className="h-[184px] w-full rounded-xl bg-surface-3/60" />}
                        >
                          <SeriesChart
                            series={d.series}
                            breakYear={Number.isFinite(d.break_year) ? d.break_year : Number.isFinite(p.year) ? p.year : null}
                          />
                        </Suspense>
                      )}
                    </WithDetail>
                  ) : (
                    <Skeleton role="status" aria-label="Preparing the chart" className="h-[184px] w-full rounded-xl bg-surface-3/60" />
                  )}
                </div>
              </Section>
              {/* below the fold even at 1920×1080: these mount just after the pictures, after the flight */}
              {rest ? (
                <>
                  <AiEvidenceSection p={p} />
                  <GroundSection p={p} centre={centre} />
                  <HansenSection p={p} />
                  <CardActions feature={feature} centre={centre} />
                </>
              ) : null}
            </>
          ) : null}
        </div>
      </div>

      <footer data-tour="card-check" className="shrink-0 border-t border-line bg-surface-2/60 px-4 py-2.5">
        <p className="line text-caption" title={`${CAPTION_LEAD} ${CAPTION_CHECK}`}>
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
  // SPEC §4 E: three rows, ≤ 120 px at 1280×720 (8 + 32 + 8 + 28 + 4 + 28 + 10 + 1 px line = 119)
  return (
    <header data-tour="card-header" className="@container shrink-0 border-b border-line px-4 pt-2 pb-2.5">
      <div className="flex h-8 items-center gap-1">
        <Button
          variant="ghost"
          onClick={onClose}
          data-card-back=""
          aria-label="Back to the sites (Esc)"
          className="-ml-2 h-8 gap-1.5 rounded-full px-2.5 text-small font-semibold text-ink-2 hover:bg-surface-2 hover:text-ink"
        >
          <ArrowLeft aria-hidden />
          Sites
        </Button>
        <div className="ml-auto flex items-center gap-0.5">
          {p ? <ViewButtons id={id} /> : null}
          {nav ? (
            <>
              <span className="mx-1 h-4 w-px bg-line" aria-hidden />
              <Button
                variant="ghost"
                onClick={nav.onPrev}
                disabled={!nav.onPrev}
                aria-label="Previous site"
                className="size-8 rounded-full p-0 text-ink-2 hover:bg-surface-2 hover:text-ink"
              >
                <ChevronLeft aria-hidden />
              </Button>
              <span className="num min-w-[56px] text-center text-small text-ink-3" aria-label={`Site ${nav.index + 1} of ${nav.total}`}>
                {nav.index + 1} / {nav.total}
              </span>
              <Button
                variant="ghost"
                onClick={nav.onNext}
                disabled={!nav.onNext}
                aria-label="Next site"
                className="size-8 rounded-full p-0 text-ink-2 hover:bg-surface-2 hover:text-ink"
              >
                <ChevronRight aria-hidden />
              </Button>
            </>
          ) : null}
        </div>
      </div>
      <div className="mt-2 flex h-7 min-w-0 items-center gap-2">
        <motion.h2
          layoutId={shared ? `site-id-${id}` : undefined}
          transition={{ duration: 0.3, ease: EASE_OUT }}
          className="num flex h-7 shrink-0 items-center rounded-full bg-ink px-3 text-small font-semibold whitespace-nowrap text-bg"
        >
          {id}
        </motion.h2>
        {p ? <PriorityBadge level={levelOf(p.priority_level)} /> : null}
        {p ? <Persistence value={p.persistence} /> : null}
      </div>
      <div ref={metaRef} className="mt-1 flex h-7 min-w-0 items-baseline gap-2">
        {p ? (
          <>
            <motion.span
              layoutId={shared ? `site-area-${id}` : undefined}
              transition={{ duration: 0.3, ease: EASE_OUT }}
              className="num shrink-0 text-title text-forest"
            >
              {formatArea(p.area)}
            </motion.span>
            <OneLine text={`lost in ${p.year} · ${formatYearWindow(p.year_window)}`} className="min-w-0 flex-1 text-small text-ink-2 tabular-nums" />
          </>
        ) : loading ? (
          <Skeleton className="h-4 w-44 self-center rounded-md bg-ink/[0.06]" />
        ) : null}
      </div>
    </header>
  );
});

/**
 * Zoom to the site and 3D relief, as icon buttons in the header (critic CR-23): both act on the main map, so they
 * sit with the navigation, not at the bottom of a long card. 3D shows its state (black when on).
 */
function ViewButtons({ id }: { id: string }) {
  const on3d = useView((s) => s.terrain3d);
  const icon = 'size-8 rounded-full p-0 text-ink-2 hover:bg-surface-2 hover:text-ink';
  return (
    <>
      <Button variant="ghost" onClick={() => useUi.getState().focusPatch(id)} aria-label="Zoom to this site" title="Zoom to this site" className={icon}>
        <ZoomIn aria-hidden />
      </Button>
      <Button
        variant="ghost"
        onClick={() => {
          if (useView.getState().terrain3d) useUi.getState().focusPatch(id);
          else useView.getState().set3d(true); // turning 3D on flies to the open site
        }}
        aria-label="See it in 3D"
        aria-pressed={on3d}
        title="See it in 3D"
        className={on3d ? 'size-8 rounded-full p-0 bg-ink text-bg hover:bg-ink hover:text-bg' : icon}
      >
        <Mountain aria-hidden />
      </Button>
    </>
  );
}

/** Opens the big before/after swipe on the main map. */
function SwipeButton() {
  const on = useView((s) => s.compare !== null);
  const setCompare = useView((s) => s.setCompare);
  return (
    // SPEC §2.8: a ghost action on the label's line (pressed = black, as the active segmented thumb: lime stays
    // for the selection and the one primary button)
    <button
      type="button"
      onClick={() => setCompare(on ? null : 0.5)}
      aria-pressed={on}
      className={
        '-my-2 flex h-7 items-center gap-1.5 rounded-full px-2.5 text-small font-semibold transition-colors duration-(--duration-hover) focus-visible:outline-2 focus-visible:outline-offset-2 ' +
        (on ? 'bg-ink text-bg' : 'text-ink-2 hover:bg-surface-2 hover:text-ink')
      }
    >
      <Columns2 className="size-3.5" aria-hidden />
      {on ? 'Swipe on' : 'Swipe on the map'}
    </button>
  );
}
