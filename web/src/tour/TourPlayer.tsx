// Tour mode: plays the steps of /tour.json over the live app. Each step is a deep link (page, area, years, layer,
// site, camera incl. pitch, bearing and 3D) with a caption shown as a lower third. The clock is the tour's own:
// step k starts exactly at the sum of the earlier steps' ms and a camera flight always takes fly_ms, so a screen
// recording of the same tour is repeatable. Space pauses, ← → step, Esc exits. Start: the Tour button or ?tour=1.
// Every exit (Esc, Close, the last step) goes back to the view from before the tour (tourStore `from`).
// Captions: {key} templates are filled from live data and the server's values; a token without a value (and any
// storyboard [placeholder]) drops its clause, so neither a raw bracket nor a dangling comma reaches the screen
// (fillCaption). The whole sentence is shown, never cut: the size steps down with its length. Reduced motion: no
// flights, orbit, drift, sweep or glide. The caption keeps clear of the spotlighted element and of the map's
// sensor caption, scale, coordinates and legend (useCaptionPlace).
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronLeft, ChevronRight, Pause, Play, X } from 'lucide-react';
import { useMeta, usePatches, useStats } from '@/api/client';
import type { PatchFeature } from '@/api/types';
import { causeLabel } from '@/lib/colors';
import { formatArea, formatInt } from '@/lib/format';
import { DUR, EASE_EXIT, EASE_OUT, flyMs, prefersReducedMotion } from '@/lib/motion';
import { goToLink, parseLink } from '@/lib/permalink';
import { useSelection } from '@/lib/useSelection';
import { cn } from '@/lib/utils';
import { useMapStore } from '@/map/mapRef';
import { shortMap } from '@/map/view';
import { useView } from '@/map/viewStore';
import { useUi } from '@/store/ui';
import { useTour, type TourStep } from './tourStore';

// hectares as everywhere on screen (DECISIONS §1: two decimals, never 93.2); thousands whole
const ha = (x: number | null | undefined) =>
  typeof x !== 'number' || !Number.isFinite(x) ? '' : x >= 1000 ? `${formatInt(x)} ha` : formatArea(x);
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

// ------------------------------------------------------------------------------------------------ captions

/** Marks a token that has no value (yet): its clause is dropped before the caption is shown. */
const GAP = '\u0000';

/**
 * Drops what a missing value would leave broken: an aside in brackets, a clause, or the whole sentence when its
 * subject (the first clause) is missing. "Telegram alerts, ␀ candidates from …, none validated" keeps the rest.
 */
function dropGaps(text: string): string {
  if (!text.includes(GAP)) return text;
  const bits = text.replace(/\s*\([^()]*\u0000[^()]*\)/g, '').split(/([.!?])\s+/);
  const sentences: string[] = [];
  for (let i = 0; i < bits.length; i += 2) sentences.push(bits[i] + (bits[i + 1] ?? ''));
  return sentences
    .map((s) => {
      if (!s.includes(GAP)) return s;
      const end = /[.!?]$/.exec(s)?.[0] ?? '';
      const parts = s.slice(0, s.length - end.length).split(/(,\s+|:\s+|;\s+|\s+[—–]\s+)/);
      if (parts[0].includes(GAP)) return '';
      let out = parts[0];
      for (let i = 1; i + 1 < parts.length; i += 2) if (!parts[i + 1].includes(GAP)) out += parts[i] + parts[i + 1];
      return out + end;
    })
    .filter((s) => s.trim())
    .join(' ')
    .trim();
}

/** The storyboard's old square-bracket placeholders that live values can fill ([k], [n], [lo–hi]). */
function bracket(token: string, v: Record<string, string>): string {
  const t = token.trim().toLowerCase();
  if (t === 'k' || t === 'n') return v[`human.${t}`] ?? v[`val.${t}`] ?? '';
  if (/^lo\s*[–-]\s*hi$/.test(t)) return v['human.ci'] ?? v['val.ci'] ?? '';
  return '';
}

/** {key} and [placeholder] tokens → values; what has no value is dropped (dropGaps); "73 %" → "73%". */
function fillCaption(caption: string, values: Record<string, string>): string {
  const text = caption
    .replace(/\{([\w.]+)\}/g, (_m, k: string) => values[k] || (k.startsWith('group.') && !k.endsWith('.pct') ? ha(0) : GAP))
    .replace(/\[([^\]]*)\]/g, (_m, k: string) => bracket(k, values) || GAP);
  return dropGaps(text).replace(/(\d) %/g, '$1%');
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
      // the storyboard's "spoken" numbers: on screen they follow DECISIONS §1 too (two decimals)
      all_ha_1: ha(s?.loss_ha),
      ha_1: ha(sel.summary.areaHa),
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
      // share of the area in view, whole percent ("73%")
      values[`group.${g}.pct`] = sel.summary.areaHa > 0 ? `${Math.round((v.ha / sel.summary.areaHa) * 100)}%` : '';
    }
    return fillCaption(step.caption, values);
  }, [step, sel.features, sel.summary, stats, patches, selectedId]);
}

// ------------------------------------------------------------------------------------------------ player

export function TourPlayer() {
  const meta = useMeta().data;
  const ready = useMapStore((s) => s.ready);
  const { active, tour, index, paused, run, error } = useTour();
  const step = active && tour ? (tour.steps[index] ?? null) : null;
  const caption = useCaption(step);
  const bar = useRef<HTMLDivElement>(null);
  const captionRef = useRef<HTMLDivElement>(null);
  /** where the camera was when this step's drift or orbit started (after the flight), and the step time then */
  const driftBase = useRef<{ zoom: number; bearing: number; t0: number } | null>(null);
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

  // a step starts: go to its link with the step's own flight time (a jump with reduced motion)
  useEffect(() => {
    if (!step || !meta) return;
    const view = useView.getState();
    view.setTouring(true);
    view.setPlaying(false);
    view.setTourPlaying(step.action === 'play_years');
    view.setXfadeMs(step.xfade_ms ?? 600);
    goToLink(step.url, meta, prefersReducedMotion() ? 0 : (step.fly_ms ?? 2200));
    const link = parseLink(step.url.startsWith('#') ? step.url : `#${step.url}`, meta);
    if (step.action === 'play_years') {
      const from = link.years?.from ?? Math.min(...meta.years.loss);
      useUi.getState().setPeriod({ from, to: from });
    }
    if (step.action === 'compare_sweep' && useView.getState().compare === null) view.setCompare(0.5);
    if (step.swipe) view.setCompare(step.swipe.from);
    // ← → while paused: the new step shows and stays paused at its start (the button still says Play)
    const now = performance.now();
    clock.current = { start: now, pausedAt: useTour.getState().paused ? now : 0, pausedTotal: 0 };
    scrollPlan.clear();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a step restarts only on `run`
  }, [run, active, meta]);

  // the tour ends (Esc, Close, the last step): stores cleaned up (tourStore.stop), then back to the view before it
  useEffect(() => {
    if (active) return;
    const v = useView.getState();
    v.setTouring(false);
    v.setTourDocked(false);
    v.setTourPlaying(false);
    v.setXfadeMs(600);
    const from = useTour.getState().from;
    if (!from || !meta) return;
    useTour.setState({ from: null });
    goToLink(from, meta, flyMs());
  }, [active, meta]);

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
    const still = prefersReducedMotion(); // no orbit, drift, sweep or glide: the step holds its picture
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
        // one move from `from` to `to`, cubic ease-in-out, starting at_ms after the flight (a jump when still)
        const w = step.swipe;
        const u = still ? (act >= w.at_ms ? 1 : 0) : Math.min(1, Math.max(0, (act - w.at_ms) / w.ms));
        useView.getState().setCompare(w.from + (w.to - w.from) * easeInOut3(u));
      } else if (step.action === 'compare_sweep' && t > fly && !still) useView.getState().setCompare(sweep(Math.min(1, act / span)));
      if (step.action === 'scroll' && step.scroll_to && t > fly + 300)
        scrollStep(step.scroll_to, still ? 1 : Math.min(1, (t - fly - 300) / Math.max(1, step.ms - fly - 1800)));
      const m = useMapStore.getState().map;
      // drift and orbit start only once the camera has arrived: setZoom/setBearing are jumps that would stop a
      // flight still in progress (a busy main thread at an area switch stranded the camera half-way, APP_ISSUES 4);
      // they start from where the flight ended, with their own clock, so nothing jumps
      const arrived = (d: number) => !!m && t > fly + d && (driftBase.current !== null || !m.isMoving());
      if (still) {
        // nothing moves while the step holds
      } else if (step.drift && m && arrived(0)) {
        // slow linear drift over the rest of the hold
        driftBase.current ??= { zoom: m.getZoom(), bearing: m.getBearing(), t0: t };
        const d = driftBase.current;
        m.setZoom(d.zoom + step.drift * Math.min(1, (t - d.t0) / Math.max(1, step.ms - d.t0)));
      } else if (link.d3 && m && arrived(200)) {
        // a 3D step that holds: the camera orbits slowly round the site, from the bearing the flight ended on
        driftBase.current ??= { zoom: m.getZoom(), bearing: m.getBearing(), t0: t };
        const d = driftBase.current;
        const ramp = Math.min(1, (t - d.t0) / 1500); // ease into the orbit, no jolt after the flight
        m.setBearing(d.bearing + ORBIT_DEG_PER_S * ((t - d.t0) / 1000) * ramp);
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
  const box = useSpotBox(step ? spot : null);
  const place = useCaptionPlace(!!step, box, captionRef);
  // docked in the right column (~340 px): the sentence takes the full width under the number and the buttons
  const narrow = typeof place.style.width === 'number' && place.style.width < 440;
  const [openCap, setOpenCap] = useState(false);
  useEffect(() => setOpenCap(false), [step?.id]);

  // moving between the bottom and the top of the map card: a short fade at the new place (no slide across the map)
  const side = useRef(place.side);
  useEffect(() => {
    if (side.current === place.side) return;
    side.current = place.side;
    captionRef.current?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: DUR.small * 1000, easing: 'ease-out' });
  }, [place.side]);

  return (
    <>
      <SpotRing target={step ? spot : null} box={box} />
      <AnimatePresence>
        {step ? (
          <motion.div
            key="tour"
            ref={captionRef}
            role="region"
            aria-label="Tour"
            aria-live="polite"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 16, transition: { duration: 0.17, ease: EASE_EXIT } }}
            transition={{ duration: DUR.sheet, ease: EASE_OUT }}
            // elev-3's shadow on Deep Forest (the caption keeps the deck's dark lower third)
            className="fixed z-[60] flex flex-col justify-center overflow-hidden rounded-2xl bg-forest text-on-forest shadow-[0_24px_64px_rgb(11_13_12/0.20)]"
            style={place.style}
          >
            <div
              className={cn(
                'flex min-w-0 items-center gap-4 px-5 pt-4 pb-3 max-sm:gap-3 max-sm:px-4 max-sm:pt-3 short:pt-3 short:pb-2',
                narrow && 'flex-wrap gap-y-2',
              )}
            >
              <span className="num grid size-9 shrink-0 place-items-center rounded-full bg-accent text-body font-bold text-ink max-sm:size-8">
                {index + 1}
              </span>
              <div className={cn('relative flex min-h-14 min-w-0 flex-1 items-center max-sm:min-h-11', narrow && 'order-last min-h-0 basis-full')}>
                <AnimatePresence mode="popLayout" initial={false}>
                  <motion.p
                    key={step.id}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, transition: { duration: DUR.hover, ease: EASE_EXIT } }}
                    transition={{ duration: DUR.panel, ease: EASE_OUT }}
                    // the whole sentence, never cut: the size steps down with its length and the bar grows upward
                    // (phone: up to 5 lines, a tap shows the rest)
                    onClick={() => setOpenCap((o) => !o)}
                    className={cn(
                      'text-balance text-on-forest',
                      caption.length <= 95 ? 'text-title' : caption.length <= 170 ? 'text-lead font-bold' : 'text-body font-bold',
                      'max-sm:text-small max-sm:font-bold',
                      !openCap && 'max-sm:line-clamp-5',
                    )}
                  >
                    {caption}
                  </motion.p>
                </AnimatePresence>
              </div>
              <div className={cn('flex shrink-0 items-center gap-1 max-sm:gap-0', narrow && 'ml-auto')}>
                <TourButton label="Previous step (←)" onClick={() => useTour.getState().prev()} disabled={index === 0} className="max-sm:hidden">
                  <ChevronLeft />
                </TourButton>
                <TourButton label={paused ? 'Play (Space)' : 'Pause (Space)'} onClick={() => useTour.getState().togglePause()}>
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
            <div className="flex gap-1 px-5 pb-4 max-sm:px-4 max-sm:pb-3 short:pb-3" aria-hidden>
              {tour?.steps.map((s, i) => (
                <div key={s.id} className="h-1 flex-1 overflow-hidden rounded-full bg-on-forest/15">
                  {i < index ? <div className="h-full w-full bg-accent" /> : null}
                  {i === index ? (
                    <div ref={bar} className={cn('h-full w-full origin-left bg-accent', paused && 'opacity-60')} style={{ transform: 'scaleX(0)' }} />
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

// ------------------------------------------------------------------------------------------------ spotlight

type Box = { x: number; y: number; w: number; h: number; r: number };

/** Finds [data-tour=<target>] and follows it (the same names the video overlays use); null while it is hidden. */
function useSpotBox(wanted: string | null): Box | null {
  // ?spot=0: no ring (for a screen capture that gets its rings from the video overlays)
  const off = useMemo(() => new URLSearchParams(window.location.search).get('spot') === '0', []);
  const target = off ? null : wanted;
  const [box, setBox] = useState<Box | null>(null);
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
  return target ? box : null;
}

/** The spotlight: a 2 px lime ring with a thin dark halo for contrast over imagery; no glow (DECISIONS §5). */
function SpotRing({ target, box }: { target: string | null; box: Box | null }) {
  return (
    <AnimatePresence>
      {target && box ? (
        <motion.div
          key={target}
          aria-hidden
          className="pointer-events-none fixed z-[59] rounded-2xl border-2 border-accent shadow-[0_0_0_4px_rgb(11_13_12/0.35)]"
          style={{ left: box.x, top: box.y, width: box.w, height: box.h, borderRadius: box.r }}
          initial={{ opacity: 0, scale: 1.04 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, transition: { duration: DUR.hover, ease: EASE_EXIT } }}
          transition={{ duration: DUR.panel, ease: EASE_OUT }}
        />
      ) : null}
    </AnimatePresence>
  );
}

// ------------------------------------------------------------------------------------------------ placement

type Place = { style: React.CSSProperties; side: 'top' | 'bottom' | 'column' };

/** Map chrome the caption must leave readable: sensor, dates and CRS, the scale, the coordinates, the legend. */
const KEEP_CLEAR =
  '[data-map-caption], [data-map-coords], [data-map-legend], [data-tour="legend"], .maplibregl-ctrl-scale, .maplibregl-ctrl-attrib';

/**
 * Over the bottom of the map card when the map is on screen (else centred at the bottom of the window, and there
 * too while the Export dialog is open, below it), at most 640 px wide, lifted above the map's own bottom chrome
 * (KEEP_CLEAR); at the top of the map card instead when that place would cover the spotlighted element. On a short
 * map it leaves the map: over the loss-by-year bars, or at the foot of the right column.
 */
function useCaptionPlace(on: boolean, spot: Box | null, caption: React.RefObject<HTMLDivElement | null>): Place {
  const [place, setPlace] = useState<Place>({ style: {}, side: 'bottom' });
  useLayoutEffect(() => {
    if (!on) return;
    let timer = 0;
    const measure = () => {
      const el = document.querySelector<HTMLElement>('section[aria-label="Map and layers"]');
      const r = el?.getBoundingClientRect();
      const W = window.innerWidth;
      const H = window.innerHeight;
      const visible =
        !useUi.getState().exportOpen && !!r && r.width > 200 && r.height > 200 && r.bottom > 0 && r.top < H && el?.closest('[inert]') === null;
      const m = W < 640 ? 8 : 12;
      const h = caption.current?.offsetHeight || 100;
      const frame =
        visible && r
          ? { left: r.left + m, width: Math.min(r.width - 2 * m, 640), top: Math.max(m, r.top + m), bottom: Math.min(H - m, r.bottom - m) }
          : { left: (W - Math.min(640, W - 24)) / 2, width: Math.min(640, W - 24), top: m + 8, bottom: H - (W < 640 ? 12 : 20) };
      const overX = (o: { left: number; right: number }) => o.left < frame.left + frame.width && o.right > frame.left;
      // the bottom place: above every chrome item under it (pushing above one item may meet the next)
      let bottom = frame.bottom;
      if (visible && el) {
        const chrome = [...el.querySelectorAll<HTMLElement>(KEEP_CLEAR)]
          .map((x) => x.getBoundingClientRect())
          .filter((o) => o.width > 0 && o.height > 0 && overX(o) && o.top > frame.top + h);
        for (let i = 0; i < chrome.length; i++) {
          const hit = chrome.find((o) => o.top < bottom && o.bottom > bottom - h);
          if (!hit) break;
          bottom = hit.top - 8;
        }
      }
      // A short map (a laptop window: 391 to 518 px) would lose a quarter to a third of its picture under the caption.
      // There the caption sits over the loss-by-year bars under the map (the funnel beside them stays readable) or,
      // when the spotlight is down there, at the foot of the right column, and the map stays whole. Only if both
      // places hold the spotlight does it go over the map. Docked, it is anchored by its foot, 8 px inside the card
      // (its corners concentric with the card's), and grows upward.
      const hitsAt = (left: number, width: number, top: number, height = h) =>
        !!spot && spot.x < left + width && spot.x + spot.w > left && spot.y < top + height && spot.y + spot.h > top;
      const short = shortMap();
      // the legend and the alerts sheet stop making room at the map's bottom; the camera does too (permalink)
      useView.getState().setTourDocked(short);
      if (visible && r && short) {
        const strip = document.querySelector<HTMLElement>('section[aria-label="Forest and loss by year"]')?.getBoundingClientRect();
        const bars = document.querySelector<HTMLElement>('[data-tour="year-bars"]')?.getBoundingClientRect();
        const column = document.querySelector<HTMLElement>('[data-side-column]')?.getBoundingClientRect();
        const docked = (left: number, width: number, foot: number, side: Place['side'], minHeight?: number) => {
          const style = { left, width, bottom: H - foot, minHeight };
          setPlace((p) => (p.side === side && JSON.stringify(p.style) === JSON.stringify(style) ? p : { style, side }));
        };
        if (strip && bars && strip.height > 0 && bars.width > 0) {
          const left = Math.max(strip.left + 8, bars.left - 12);
          const width = strip.right - 8 - left;
          const foot = strip.bottom - 8;
          // it covers the bars' whole height (never half a heading above it), and at most 24 px of the map's bottom edge
          const minHeight = strip.height - 16;
          const tall = Math.max(h, minHeight);
          if (foot - tall >= r.bottom - 24 && !hitsAt(left, width, foot - tall, tall)) return docked(left, width, foot, 'bottom', minHeight);
        }
        if (column && column.height > 0) {
          const foot = column.bottom - 8;
          if (foot - h >= column.top && !hitsAt(column.left + 8, column.width - 16, foot - h)) {
            return docked(column.left + 8, column.width - 16, foot, 'column');
          }
        }
      }
      const hits = (top: number) => hitsAt(frame.left, frame.width, top);
      const side: Place['side'] = hits(bottom - h) && !hits(frame.top) ? 'top' : 'bottom';
      const style: React.CSSProperties =
        side === 'top' ? { left: frame.left, width: frame.width, top: frame.top } : { left: frame.left, width: frame.width, bottom: H - bottom };
      setPlace((p) => (p.side === side && JSON.stringify(p.style) === JSON.stringify(style) ? p : { style, side }));
    };
    const loop = () => {
      measure();
      timer = window.setTimeout(loop, 250);
    };
    loop();
    window.addEventListener('resize', measure);
    // a new sentence or a narrower place changes the caption's height: place it again at once
    const ro = new ResizeObserver(() => measure());
    if (caption.current) ro.observe(caption.current);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('resize', measure);
      ro.disconnect();
    };
  }, [on, spot, caption]);
  return place;
}

/** A control on the Deep Forest caption: 32 px ghost icon button (44 px on a phone), lime focus ring. */
function TourButton({
  label,
  onClick,
  disabled,
  className,
  children,
}: {
  className?: string;
  label: string;
  onClick: () => void;
  disabled?: boolean;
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
        'grid size-8 shrink-0 place-items-center rounded-full text-on-forest/85 transition-colors duration-(--duration-hover) hover:bg-on-forest/10 hover:text-on-forest focus-visible:outline-accent disabled:opacity-35 disabled:hover:bg-transparent max-sm:size-11 [&_svg]:size-4',
        className,
      )}
    >
      {children}
    </button>
  );
}
