// Tour mode: plays the steps of /tour.json over the live app. Each step is a deep link (page, area, years, layer,
// site, camera incl. pitch, bearing and 3D) with a caption shown as a lower third. The clock is the tour's own:
// step k starts exactly at the sum of the earlier steps' ms and a camera flight always takes fly_ms, so a screen
// recording of the same tour is repeatable. Space pauses, ← → step, Esc exits. Start: the Tour button or ?tour=1.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronLeft, ChevronRight, Pause, Play, X } from 'lucide-react';
import { useMeta, usePatches, useStats } from '@/api/client';
import type { PatchFeature } from '@/api/types';
import { causeLabel } from '@/lib/colors';
import { formatArea, formatInt } from '@/lib/format';
import { EASE_OUT, prefersReducedMotion } from '@/lib/motion';
import { goToLink, parseLink, siteBearing } from '@/lib/permalink';
import { useSelection } from '@/lib/useSelection';
import { cn } from '@/lib/utils';
import { useMapStore } from '@/map/mapRef';
import { useView } from '@/map/viewStore';
import { useUi } from '@/store/ui';
import { useTour, type TourStep } from './tourStore';

// as the headline: thousands whole, else one decimal ("19.6 ha"); two decimals only in tables and exports
const ha = (x: number | null | undefined) =>
  typeof x !== 'number' || !Number.isFinite(x) ? '' : x >= 1000 ? `${formatInt(x)} ha` : `${x.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} ha`;
const ORBIT_DEG_PER_S = 2.2;
const easeInOut3 = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

/** Compare handle over a step: 50 % → 18 % → 82 % → 50 %, eased, after the flight. */
function sweep(t: number): number {
  const keys = [0.5, 0.18, 0.82, 0.5];
  const seg = Math.min(keys.length - 2, Math.floor(t * (keys.length - 1)));
  const local = t * (keys.length - 1) - seg;
  return keys[seg] + (keys[seg + 1] - keys[seg]) * easeInOut(Math.min(1, Math.max(0, local)));
}

function useCaption(step: TourStep | null): string {
  const sel = useSelection();
  const stats = useStats().data;
  const patches = usePatches().data;
  const selectedId = useUi((s) => s.selectedId);
  return useMemo(() => {
    if (!step) return '';
    const s = stats?.summary;
    const patch: PatchFeature | undefined = patches?.features.find((f) => f.properties.id === selectedId);
    const groups: Record<string, { ha: number; sites: number }> = {};
    for (const f of sel.features) {
      const g = f.properties.cause_group ?? f.properties.presumed_cause;
      groups[g] ??= { ha: 0, sites: 0 };
      groups[g].ha += f.properties.area;
      groups[g].sites += 1;
    }
    const values: Record<string, string> = {
      ...useTour.getState().values,
      sites: formatInt(sel.summary.count),
      ha: ha(sel.summary.areaHa),
      all_sites: formatInt(s?.patches ?? patches?.features.length),
      all_ha: ha(s?.loss_ha),
      // one decimal, for spoken numbers ("93.2 ha")
      all_ha_1: typeof s?.loss_ha === 'number' ? `${s.loss_ha.toFixed(1)} ha` : '',
      ha_1: `${sel.summary.areaHa.toFixed(1)} ha`,
      baseline_ha: ha(s?.loss_baseline_ha),
      v2_ha: ha(s?.loss_v2_candidates_ha),
      'patch.id': patch?.properties.id ?? '',
      'patch.area': patch ? formatArea(patch.properties.area) : '',
      'patch.year': patch ? String(patch.properties.year) : '',
      'patch.cause_label': patch ? causeLabel(patch.properties).replace(/^\w/, (c) => c.toLowerCase()) : '',
      'patch.district': patch?.properties.district ?? '',
    };
    for (const [g, v] of Object.entries(groups)) {
      values[`group.${g}.ha`] = ha(v.ha);
      values[`group.${g}.sites`] = formatInt(v.sites);
      // share of the area in view, whole percent ("73 %")
      values[`group.${g}.pct`] = sel.summary.areaHa > 0 ? `${Math.round((v.ha / sel.summary.areaHa) * 100)} %` : '';
    }
    return step.caption.replace(/\{([\w.]+)\}/g, (_m, k: string) => values[k] ?? (k.startsWith('group.') ? ha(0) : ''));
  }, [step, sel.features, sel.summary, stats, patches, selectedId]);
}

export function TourPlayer() {
  const meta = useMeta().data;
  const ready = useMapStore((s) => s.ready);
  const { active, tour, index, paused, run, error } = useTour();
  const step = active && tour ? (tour.steps[index] ?? null) : null;
  const caption = useCaption(step);
  const bar = useRef<HTMLDivElement>(null);
  const driftBase = useRef<number | null>(null);
  const [spot, setSpot] = useState<string | null>(null);
  const spotRef = useRef<string | null>(null);
  useEffect(() => {
    if (!active) {
      spotRef.current = null;
      setSpot(null);
    }
  }, [active]);
  const clock = useRef({ start: 0, pausedAt: 0, pausedTotal: 0 });

  // ?tour=1 (or ?tour=<name>) starts the tour once the map is ready; &step=N starts at step N (1-based)
  const auto = useRef(false);
  useEffect(() => {
    if (auto.current || !meta || !ready) return;
    const q = new URLSearchParams(window.location.search);
    const t = q.get('tour');
    if (!t || t === '0') return;
    auto.current = true;
    void useTour.getState().start(t === '1' ? 'tour' : t, Math.max(0, Number(q.get('step') ?? 1) - 1));
  }, [meta, ready]);

  useEffect(() => {
    if (error) console.warn(`Tour: ${error}`);
  }, [error]);

  // a step starts: go to its link with the step's own flight time
  useEffect(() => {
    if (!step || !meta) return;
    const view = useView.getState();
    view.setTouring(true);
    view.setPlaying(false);
    view.setTourPlaying(step.action === 'play_years');
    view.setXfadeMs(step.xfade_ms ?? 600);
    goToLink(step.url, meta, step.fly_ms ?? 2200);
    const link = parseLink(step.url.startsWith('#') ? step.url : `#${step.url}`, meta);
    if (step.action === 'play_years') {
      const from = link.years?.from ?? Math.min(...meta.years.loss);
      useUi.getState().setPeriod({ from, to: from });
    }
    if (step.action === 'compare_sweep' && useView.getState().compare === null) view.setCompare(0.5);
    if (step.swipe) view.setCompare(step.swipe.from);
    clock.current = { start: performance.now(), pausedAt: 0, pausedTotal: 0 };
    scrollPlan.clear();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a step restarts only on `run`
  }, [run, active, meta]);

  useEffect(() => {
    if (!active) {
      const v = useView.getState();
      v.setTouring(false);
      v.setTourPlaying(false);
      v.setXfadeMs(600);
      return;
    }
  }, [active]);

  // pause bookkeeping
  useEffect(() => {
    const c = clock.current;
    if (paused) c.pausedAt = performance.now();
    else if (c.pausedAt) {
      c.pausedTotal += performance.now() - c.pausedAt;
      c.pausedAt = 0;
    }
  }, [paused]);

  // the clock: progress bar, actions, and the hand-over to the next step
  useEffect(() => {
    if (!step || !meta) return;
    let raf = 0;
    const years = meta.years.loss;
    const link = parseLink(step.url.startsWith('#') ? step.url : `#${step.url}`, meta);
    const fly = step.fly_ms ?? 2200;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const c = clock.current;
      if (c.pausedAt) return;
      const t = performance.now() - c.start - c.pausedTotal;
      if (bar.current) bar.current.style.transform = `scaleX(${Math.min(1, t / step.ms)})`;
      const act = Math.max(0, t - fly);
      const span = Math.max(1, step.ms - fly - 1500); // the full picture holds 1.5 s at the end
      if (step.action === 'play_years') {
        const from = link.years?.from ?? Math.min(...years);
        const to = link.years?.to ?? Math.max(...years);
        const n = to - from + 1;
        const k = Math.min(n - 1, Math.floor((act / span) * n));
        const p = useUi.getState().period;
        if (p.from !== from || p.to !== from + k) useUi.getState().setPeriod({ from, to: from + k });
      }
      if (step.swipe && t > fly) {
        // one move from `from` to `to`, cubic ease-in-out, starting at_ms after the flight
        const w = step.swipe;
        const u = Math.min(1, Math.max(0, (act - w.at_ms) / w.ms));
        useView.getState().setCompare(w.from + (w.to - w.from) * easeInOut3(u));
      } else if (step.action === 'compare_sweep' && t > fly) useView.getState().setCompare(sweep(Math.min(1, act / span)));
      if (step.action === 'scroll' && step.scroll_to && t > fly + 300) scrollStep(step.scroll_to, Math.min(1, (t - fly - 300) / Math.max(1, step.ms - fly - 1800)));
      const m = useMapStore.getState().map;
      if (step.drift && m && t > fly) {
        // slow linear drift over the hold, from the camera the flight ended on
        if (driftBase.current === null) driftBase.current = m.getZoom();
        const hold = Math.max(1, step.ms - fly);
        m.setZoom(driftBase.current + step.drift * Math.min(1, act / hold));
      } else if (link.d3 && t > fly + 200) {
        // a 3D step that holds: the camera orbits slowly round the site (deterministic: from the step clock)
        const b0 = link.cam?.bearing ?? (link.patch ? siteBearing(useMapStore.getState().patchProps?.(link.patch)?.northness) : 0);
        const ramp = Math.min(1, (t - fly - 200) / 1500); // ease into the orbit, no jolt after the flight
        m?.setBearing(b0 + ORBIT_DEG_PER_S * ((t - fly - 200) / 1000) * ramp);
      }
      const spot = step.spot?.filter((x) => t >= x.at_ms && (x.ms === undefined || t < x.at_ms + x.ms)).pop()?.target ?? null;
      if (spot !== spotRef.current) {
        spotRef.current = spot;
        setSpot(spot);
      }
      if (t >= step.ms) {
        cancelAnimationFrame(raf);
        useTour.getState().next();
      }
    };
    driftBase.current = null;
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [step, meta, run]);

  // keyboard
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      const t = useTour.getState();
      if (e.key === ' ' || e.code === 'Space') t.togglePause();
      else if (e.key === 'ArrowRight') t.next();
      else if (e.key === 'ArrowLeft') t.prev();
      else if (e.key === 'Escape') t.stop();
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener('keydown', onKey, { capture: true });
    return () => window.removeEventListener('keydown', onKey, { capture: true });
  }, [active]);

  const n = tour?.steps.length ?? 0;
  const place = useMapFramePlace(!!step);
  const [openCap, setOpenCap] = useState(false);
  useEffect(() => setOpenCap(false), [step?.id]);
  return (
    <>
    <SpotRing target={step ? spot : null} />
    <AnimatePresence>
      {step ? (
        <motion.div
          key="tour"
          role="region"
          aria-label="Tour"
          aria-live="polite"
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 24 }}
          transition={{ duration: 0.4, ease: EASE_OUT }}
          className="fixed z-[60] overflow-hidden rounded-[22px] text-ivory shadow-[0_24px_60px_-20px_rgb(11_13_12/0.7)] ring-1 ring-ivory/10"
          style={{ backgroundColor: '#1d4738', ...place }}
        >
          <div className="flex min-w-0 items-center gap-4 px-5 py-4 max-sm:gap-3 max-sm:px-4 max-sm:py-3">
            <span className="num grid size-10 shrink-0 place-items-center rounded-full bg-signal text-[15px] font-extrabold text-ink max-sm:size-8 max-sm:text-[13px]">
              {index + 1}
            </span>
            <div className="relative min-h-[52px] min-w-0 flex-1 max-sm:min-h-[44px]">
              <AnimatePresence mode="popLayout" initial={false}>
                <motion.p
                  key={step.id}
                  initial={{ opacity: 0, y: 14 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -10 }}
                  transition={{ duration: 0.45, ease: EASE_OUT }}
                  // the whole sentence, never cut: the size steps down with its length and the bar grows upward
                  // (desktop up to 4 lines; phone up to 5, a tap shows the rest)
                  onClick={() => setOpenCap((o) => !o)}
                  className={cn(
                    'font-bold tracking-[-0.01em] text-balance',
                    caption.length <= 95
                      ? 'text-[19px] leading-[26px] 2xl:text-[22px] 2xl:leading-[30px]'
                      : caption.length <= 170
                        ? 'text-[16.5px] leading-[23px] 2xl:text-[19px] 2xl:leading-[26px]'
                        : 'text-[15px] leading-[21px] 2xl:text-[17px] 2xl:leading-[24px]',
                    'max-sm:text-[13px] max-sm:leading-[18px]',
                    !openCap && 'max-sm:line-clamp-5',
                  )}
                >
                  {caption}
                </motion.p>
              </AnimatePresence>
            </div>
            <div className="flex shrink-0 items-center gap-1 max-sm:gap-0">
              <TourButton label="Previous step (←)" onClick={() => useTour.getState().prev()} disabled={index === 0} className="max-sm:hidden">
                <ChevronLeft />
              </TourButton>
              <TourButton label={paused ? 'Play (Space)' : 'Pause (Space)'} onClick={() => useTour.getState().togglePause()} strong>
                {paused ? <Play className="fill-current" /> : <Pause className="fill-current" />}
              </TourButton>
              <TourButton label="Next step (→)" onClick={() => useTour.getState().next()} disabled={index >= n - 1}>
                <ChevronRight />
              </TourButton>
              <TourButton label="Exit the tour (Esc)" onClick={() => useTour.getState().stop()}>
                <X />
              </TourButton>
            </div>
          </div>
          <div className="flex h-1 gap-1 px-5 pb-3 max-sm:px-4" aria-hidden>
            {tour?.steps.map((s, i) => (
              <div key={s.id} className="h-1 flex-1 overflow-hidden rounded-full bg-ivory/15">
                {i < index ? <div className="h-full w-full bg-signal" /> : null}
                {i === index ? (
                  <div ref={bar} className={cn('h-full w-full origin-left bg-signal', paused && 'opacity-60')} style={{ transform: 'scaleX(0)' }} />
                ) : null}
              </div>
            ))}
          </div>
        </motion.div>
      ) : null}
    </AnimatePresence>
    </>
  );
}

/** `action: "scroll"`: the scroll box holding `scroll_to` glides from where it was to that element (eased). */
const scrollPlan = new Map<string, { box: HTMLElement; from: number; to: number }>();
function scrollStep(target: string, u: number): void {
  let plan = scrollPlan.get(target);
  if (!plan) {
    const el =
      document.querySelector<HTMLElement>(`[data-tour="${target}"]`) ??
      [...document.querySelectorAll<HTMLElement>('h1, h2, h3')].find((h) => h.textContent?.trim() === target) ??
      null;
    if (!el) return;
    let box: HTMLElement | null = el.parentElement;
    while (box && !(box.scrollHeight > box.clientHeight + 4 && /(auto|scroll)/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
    const scroller = box ?? (document.scrollingElement as HTMLElement | null);
    if (!scroller) return;
    const from = scroller.scrollTop;
    const to = Math.max(0, Math.min(scroller.scrollHeight - scroller.clientHeight, from + el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 24));
    plan = { box: scroller, from, to };
    scrollPlan.set(target, plan);
  }
  plan.box.scrollTop = plan.from + (plan.to - plan.from) * easeInOut3(u);
}

/** The spotlight: a lime ring that finds [data-tour=<target>] and follows it (the same names the video overlays use). */
function SpotRing({ target: wanted }: { target: string | null }) {
  let target = wanted;
  const [box, setBox] = useState<{ x: number; y: number; w: number; h: number; r: number } | null>(null);
  // ?spot=0: no ring (for a screen capture that gets its rings from the video overlays)
  const off = useMemo(() => new URLSearchParams(window.location.search).get('spot') === '0', []);
  if (off) target = null;
  useEffect(() => {
    if (!target) {
      setBox(null);
      return;
    }
    let raf = 0;
    let shown = false;
    const measure = () => {
      raf = requestAnimationFrame(measure);
      const el = document.querySelector<HTMLElement>(`[data-tour="${target}"]`);
      const r = el?.getBoundingClientRect();
      if (!el || !r || r.width < 2 || el.closest('[inert]')) return setBox((b) => (b ? null : b));
      // once per spot: a target below the fold of a scrolling panel (the card opens on its pictures) scrolls into view
      if (!shown) {
        shown = true;
        el.scrollIntoView({ block: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
      }
      const radius = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 12;
      const next = { x: r.left - 6, y: r.top - 6, w: r.width + 12, h: r.height + 12, r: radius + 6 };
      setBox((b) => (b && Math.abs(b.x - next.x) < 0.5 && Math.abs(b.y - next.y) < 0.5 && Math.abs(b.w - next.w) < 0.5 && Math.abs(b.h - next.h) < 0.5 ? b : next));
    };
    measure();
    return () => cancelAnimationFrame(raf);
  }, [target]);
  return (
    <AnimatePresence>
      {target && box ? (
        <motion.div
          key={target}
          aria-hidden
          className="pointer-events-none fixed z-[59] rounded-2xl border-[3px] border-signal shadow-[0_0_0_4px_rgb(11_13_12/0.35),0_0_28px_6px_rgb(200_243_106/0.55)]"
          style={{ left: box.x, top: box.y, width: box.w, height: box.h, borderRadius: box.r }}
          initial={{ opacity: 0, scale: 1.08 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 1.04 }}
          transition={{ duration: 0.3, ease: EASE_OUT }}
        />
      ) : null}
    </AnimatePresence>
  );
}

/** Over the bottom of the map card when the map is on screen; else centred at the bottom of the window. */
function useMapFramePlace(on: boolean): React.CSSProperties {
  const [place, setPlace] = useState<React.CSSProperties>({});
  useLayoutEffect(() => {
    if (!on) return;
    let raf = 0;
    const measure = () => {
      const el = document.querySelector<HTMLElement>('section[aria-label="Map and layers"]');
      const r = el?.getBoundingClientRect();
      const W = window.innerWidth;
      const H = window.innerHeight;
      // with the Export dialog open the bar goes to the bottom of the window, below the dialog
      const visible =
        !useUi.getState().exportOpen && r && r.width > 200 && r.height > 200 && r.bottom > 0 && r.top < H && el?.closest('[inert]') === null;
      const m = W < 640 ? 8 : 14;
      const next: React.CSSProperties = visible
        ? { left: r.left + m, width: Math.min(r.width - 2 * m, 900), bottom: Math.max(m, H - r.bottom + m) }
        : { left: (W - Math.min(880, W - 24)) / 2, width: Math.min(880, W - 24), bottom: W < 640 ? 12 : 20 };
      setPlace((p) => (JSON.stringify(p) === JSON.stringify(next) ? p : next));
    };
    const loop = () => {
      measure();
      raf = window.setTimeout(loop, 250) as unknown as number;
    };
    loop();
    window.addEventListener('resize', measure);
    return () => {
      window.clearTimeout(raf);
      window.removeEventListener('resize', measure);
    };
  }, [on]);
  return place;
}

function TourButton({
  label,
  onClick,
  disabled,
  strong,
  className,
  children,
}: {
  className?: string;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  strong?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        'grid size-9 place-items-center rounded-full transition-colors outline-none focus-visible:ring-2 focus-visible:ring-signal disabled:opacity-35 max-sm:size-11 [&_svg]:size-[18px]',
        strong ? 'bg-ivory text-ink hover:bg-white' : 'text-ivory/85 hover:bg-ivory/10 hover:text-ivory',
        className,
      )}
    >
      {children}
    </button>
  );
}
