// Tour mode state: the steps of /tour.json (or /<name>.json), where we are, and the pause. The clock and the
// camera live in TourPlayer. Grammar and schema: NIGHT/tour_contract.md.
// `from` is the view before the tour started (the Map screen's full link incl. camera, else the route): every exit
// (Esc, Close, the end) cleans up (resetToBase) and TourPlayer then goes back to it, so a presenter who stops the
// tour gets their screen back. Variants come from /api/tour/state; without that endpoint, from people's tally in
// /api/validation and /api/validation/people (the numbers the Validation screen shows), so captions fill themselves
// once people's labels arrive.
import { create } from 'zustand';
import type { Validation } from '@/api/types';
import { currentHash } from '@/lib/permalink';
import { useMapStore } from '@/map/mapRef';
import { useView } from '@/map/viewStore';
import { useUi } from '@/store/ui';

export interface TourStep {
  id: string;
  url: string;
  caption: string;
  ms: number;
  fly_ms?: number;
  action?: 'play_years' | 'compare_sweep' | 'scroll';
  /** spotlight rings: a lime ring round the element with data-tour="<target>" from at_ms, for ms (default to the end) */
  spot?: { target: string; at_ms: number; ms?: number }[];
  /** contract v2: raster cross-fade time (default 600), hold drift in zoom levels, one swipe-handle move */
  xfade_ms?: number;
  drift?: number;
  swipe?: { from: number; to: number; ms: number; at_ms: number };
  /** action "scroll": the element (data-tour name or a heading's text) the page glides to during the hold */
  scroll_to?: string;
}

export interface Tour {
  version: number;
  title?: string;
  steps: TourStep[];
}

interface TourState {
  active: boolean;
  tour: Tour | null;
  index: number;
  paused: boolean;
  /** caption values from the server (/api/tour/state): people's k, n, interval; alert counts */
  values: Record<string, string>;
  /** bumped on every (re)start of a step, so the player restarts its clock even on the same index */
  run: number;
  error: string | null;
  /** the hash to go back to when the tour ends; null when there is nothing to restore */
  from: string | null;
  start(name?: string, index?: number): Promise<void>;
  stop(): void;
  go(index: number): void;
  next(): void;
  prev(): void;
  togglePause(): void;
}

const clampMs = (x: unknown, d: number) => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : d);

/** `spot` entries, or the video storyboard's ring overlays ({type: "ring", target: "[data-tour=x]", at_ms}). */
function spotsOf(s: TourStep & { overlay?: unknown }): TourStep['spot'] {
  const raw: unknown[] = Array.isArray(s.spot) ? s.spot : Array.isArray(s.overlay) ? s.overlay.filter((o) => (o as { type?: string })?.type === 'ring') : [];
  const out: NonNullable<TourStep['spot']> = [];
  for (const r of raw) {
    const o = r as { target?: unknown; at_ms?: unknown; ms?: unknown };
    const name = typeof o.target === 'string' ? (/data-tour=["']?([\w-]+)/.exec(o.target)?.[1] ?? o.target) : null;
    if (!name || !/^[\w-]+$/.test(name)) continue;
    out.push({ target: name, at_ms: typeof o.at_ms === 'number' ? o.at_ms : 0, ms: typeof o.ms === 'number' ? o.ms : undefined });
  }
  return out.length ? out : undefined;
}

type Variant = { url?: string; caption?: string; skip?: boolean; ms?: number };
type TourServerState = { human?: boolean; false_alarm?: string | null; values?: Record<string, string> };

/** Picks each step's variant and fills {false_alarm} (the server's rule-chosen site); unusable result -> pending.
 *  start() then drops that step if the server has no picture of the site (sitePictured). */
function applyVariants(steps: unknown[], state: TourServerState): unknown[] {
  const vals = state.values ?? {};
  // a people's or headline number the server cannot fill yet: that text must not be shown
  const unfilled = (t?: string) =>
    !!t && (t.match(/\{([\w.]+)\}/g) ?? []).some((m) => /^\{(human|headline)\./.test(m) && !(m.slice(1, -1) in vals));
  const out: unknown[] = [];
  for (const raw of steps) {
    const s = { ...(raw as Record<string, unknown>) };
    const v = s.variants as Record<string, Variant> | undefined;
    if (v && typeof v === 'object') {
      const pending = v.pending ?? v.pending_human;
      let pick = state.human ? (v.result ?? v.human ?? pending) : pending;
      const needsSite = (x?: Variant) => !!x && [x.url, x.caption].some((t) => typeof t === 'string' && t.includes('{false_alarm}'));
      if (pick && needsSite(pick) && !state.false_alarm) pick = pending;
      if (pick && pick !== pending && unfilled(pick.caption ?? (s.caption as string))) pick = pending;
      if (!pick && unfilled(s.caption as string)) continue;
      if (pick?.skip) continue;
      if (pick?.url) s.url = pick.url;
      if (pick?.caption !== undefined) s.caption = pick.caption;
      if (typeof pick?.ms === 'number' && pick.ms > 0) s.ms = pick.ms;
    }
    for (const k of ['url', 'caption'] as const)
      if (typeof s[k] === 'string' && state.false_alarm) s[k] = (s[k] as string).split('{false_alarm}').join(state.false_alarm);
    if (typeof s.url === 'string' && s.url.includes('{false_alarm}')) continue; // never a link to no site
    out.push(s);
  }
  return out;
}

const unit = (x: unknown, d: number) => (typeof x === 'number' && Number.isFinite(x) ? Math.min(0.98, Math.max(0.02, x)) : d);
function swipeOf(v: unknown): TourStep['swipe'] {
  if (!v || typeof v !== 'object') return undefined;
  const o = v as Record<string, unknown>;
  return {
    from: unit(o.from, 0.15),
    to: unit(o.to, 0.85),
    ms: typeof o.ms === 'number' && o.ms > 0 ? o.ms : 4000,
    at_ms: typeof o.at_ms === 'number' && o.at_ms >= 0 ? o.at_ms : 0,
  };
}

function clean(t: unknown): Tour {
  const raw = (t ?? {}) as Partial<Tour>;
  const steps = (Array.isArray(raw.steps) ? raw.steps : [])
    .filter((s): s is TourStep => !!s && typeof s.url === 'string')
    .map((s, i) => {
      const ms = clampMs(s.ms, 8000);
      return {
        id: typeof s.id === 'string' ? s.id : `step-${i + 1}`,
        url: s.url,
        caption: typeof s.caption === 'string' ? s.caption : '',
        ms,
        fly_ms: Math.min(typeof s.fly_ms === 'number' && s.fly_ms >= 0 ? s.fly_ms : 2200, Math.max(0, ms - 500)),
        action: s.action === 'play_years' || s.action === 'compare_sweep' || s.action === 'scroll' ? s.action : undefined,
        scroll_to: typeof s.scroll_to === 'string' ? s.scroll_to : undefined,
        spot: spotsOf(s),
        xfade_ms: typeof s.xfade_ms === 'number' && s.xfade_ms >= 0 ? s.xfade_ms : 600,
        drift: (s.drift as unknown) === true ? 0.04 : typeof s.drift === 'number' && Number.isFinite(s.drift) ? s.drift : 0,
        swipe: swipeOf(s.swipe),
      };
    });
  return { version: Number(raw.version) || 1, title: raw.title, steps };
}

const pct = (x: number) => Math.round(x * 100);
const int = (x: number) => x.toLocaleString('en-US');

/**
 * People's tally inside the map, as the Validation screen reads it (state B): v3 precision when people labelled
 * points (labels.person > 0 or people.state "human"), else the five-way count; null before any label by people.
 */
export function peopleTally(v: unknown, p: unknown): { k: string; n: string; p: string; lo: string; hi: string; ci: string } | null {
  const val = (v && typeof v === 'object' ? v : {}) as Partial<Validation>;
  const ppl = (p && typeof p === 'object' ? p : {}) as { state?: string; five?: { yes?: unknown; no?: unknown } | null };
  const rows = Array.isArray(val.loss) ? val.loss : [];
  const prec = (rows.find((r) => r?.version === 'v3') ?? rows.find((r) => r?.version === 'improved'))?.precision;
  if (!((prec?.labels?.person ?? 0) > 0 || ppl.state === 'human')) return null;
  const out = { k: '', n: '', p: '', lo: '', hi: '', ci: '' };
  if (prec && typeof prec.k === 'number' && typeof prec.n === 'number' && prec.n > 0) {
    out.k = int(prec.k);
    out.n = int(prec.n);
    if (typeof prec.value === 'number') out.p = `${pct(prec.value)}%`;
    if (typeof prec.lo === 'number' && typeof prec.hi === 'number') {
      out.lo = `${pct(prec.lo)}%`;
      out.hi = `${pct(prec.hi)}%`;
      out.ci = `${pct(prec.lo)}–${pct(prec.hi)}%`;
    }
  } else if (ppl.five && typeof ppl.five.yes === 'number' && typeof ppl.five.no === 'number' && ppl.five.yes + ppl.five.no > 0) {
    out.k = int(ppl.five.yes);
    out.n = int(ppl.five.yes + ppl.five.no);
  }
  return out.k ? out : null;
}

/**
 * False when the server has no picture of the site: the z15 true-colour 2025 tile at its centre comes back
 * empty (204: not cached, and no Earth Engine to fetch it). An offline demo bundle warms the tour views and the
 * largest sites only, and the rule-chosen false alarm can be a small site outside them; its step then flew to a
 * blank map. Asked with a real tile, not /api/tiles/missing, which says "live" whenever the server is not in
 * offline mode. A server outside offline mode first tries Earth Engine, which can take seconds; start() asks in
 * the background (the step comes about 90 s in), and no answer within 20 s counts as no picture.
 */
async function sitePictured(id: string): Promise<boolean> {
  try {
    const r = await fetch(`/api/patches/${encodeURIComponent(id)}`, { cache: 'no-store' });
    if (!r.ok) return true;
    const pts: number[][] = [];
    const walk = (c: unknown): void => {
      if (!Array.isArray(c)) return;
      if (typeof c[0] === 'number' && typeof c[1] === 'number') pts.push(c as number[]);
      else c.forEach(walk);
    };
    walk(((await r.json()) as { feature?: { geometry?: { coordinates?: unknown } } }).feature?.geometry?.coordinates);
    if (!pts.length) return true;
    const lon = pts.reduce((s, p) => s + p[0], 0) / pts.length;
    const lat = (pts.reduce((s, p) => s + p[1], 0) / pts.length) * (Math.PI / 180);
    const n = 2 ** 15;
    const x = Math.floor(((lon + 180) / 360) * n);
    const y = Math.floor(((1 - Math.log(Math.tan(lat) + 1 / Math.cos(lat)) / Math.PI) / 2) * n);
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 20000);
    const t = await fetch(`/tiles/truecolor_2025/15/${x}/${y}.png`, { signal: ctl.signal }).finally(() => clearTimeout(timer));
    return t.status !== 204;
  } catch (e) {
    return !(e instanceof DOMException && e.name === 'AbortError');
  }
}

/** Without /api/tour/state: `human` and the {human.*} / {val.*} values from the validation answers. */
async function stateFromValidation(): Promise<TourServerState> {
  try {
    const get = (u: string) => fetch(u, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null));
    const [v, p] = await Promise.all([get('/api/validation'), get('/api/validation/people')]);
    const t = peopleTally(v, p);
    if (!t) return {};
    const values: Record<string, string> = {};
    for (const [k, x] of Object.entries(t)) {
      if (!x) continue;
      values[`human.${k}`] = x;
      values[`val.${k}`] = x;
    }
    return { human: true, values };
  } catch {
    return {};
  }
}

/** The view to come back to: on the Map screen its whole state (area, years, layer, site, swipe, 3D, camera). */
function viewNow(): string {
  const h = window.location.hash;
  const page = h.replace(/^#\/?/, '').split('?')[0].replace(/\/.*$/, '') || 'map';
  return page === 'map' ? currentHash() : h || '#/map';
}

/** Esc or Exit mid-tour: back to a clean base view (no 3D, swipe, dim, panels or tour-opened card). */
function resetToBase(): void {
  if (!useTour.getState().active) return;
  const v = useView.getState();
  v.set3d(false);
  v.setCompare(null);
  v.setTourPlaying(false);
  const ui = useUi.getState();
  ui.setShowPatches(true);
  ui.setExportOpen(false);
  ui.setOverlayOnly(null);
  ui.select(null);
  const m = useMapStore.getState().map;
  if (m && (m.getPitch() > 0 || m.getBearing() !== 0)) m.easeTo({ pitch: 0, bearing: 0, duration: 600 });
}

export const useTour = create<TourState>()((set, get) => ({
  active: false,
  tour: null,
  index: 0,
  values: {},
  paused: false,
  run: 0,
  error: null,
  from: null,
  start: async (name = 'tour', index = 0) => {
    // taken at the press, before the fetches; a restart while playing keeps the first one
    const from = get().active ? get().from : viewNow();
    try {
      const file = /^[\w-]+$/.test(name) ? name : 'tour';
      const r = await fetch(`/${file}.json`, { cache: 'no-store' });
      if (!r.ok) throw new Error(`/${file}.json: ${r.status}`);
      const raw = (await r.json()) as { steps?: unknown[] };
      // variants: `result` once people's labels are in, else `pending`; `skip` drops a step (contract v2)
      let state: TourServerState | null = null;
      try {
        const sr = await fetch('/api/tour/state', { cache: 'no-store' });
        if (sr.ok) state = await sr.json();
      } catch {
        // no state endpoint: read people's tally from the validation answers below
      }
      state ??= await stateFromValidation();
      raw.steps = applyVariants(raw.steps ?? [], state);
      const tour = clean(raw);
      if (!tour.steps.length) throw new Error('the tour has no steps');
      set({ values: state.values ?? {} });
      set({ active: true, tour, index: Math.min(Math.max(0, index), tour.steps.length - 1), paused: false, run: get().run + 1, error: null, from });
      // a false alarm the server has no picture of: its step is dropped before the tour gets there, never a blank map
      const fa = state.false_alarm;
      if (fa)
        void sitePictured(fa).then((ok) => {
          const now = get();
          const i = now.tour === tour ? tour.steps.findIndex((s) => s.url.includes(`patch=${fa}`)) : -1;
          if (!ok && now.active && i > now.index) set({ tour: { ...tour, steps: tour.steps.filter((_, j) => j !== i) } });
        });
    } catch (e) {
      set({ active: false, error: e instanceof Error ? e.message : String(e) });
    }
  },
  stop: () => {
    resetToBase();
    // F5 after the tour must not start it again: drop ?tour and ?step from the address bar
    const q = new URLSearchParams(window.location.search);
    if (q.has('tour') || q.has('step')) {
      q.delete('tour');
      q.delete('step');
      const rest = q.toString();
      window.history.replaceState(null, '', `${window.location.pathname}${rest ? `?${rest}` : ''}${window.location.hash}`);
    }
    set({ active: false, paused: false });
  },
  go: (index) => {
    const n = get().tour?.steps.length ?? 0;
    if (index < 0 || index >= n) return;
    set({ index, run: get().run + 1 });
  },
  next: () => {
    const { index, tour } = get();
    if (!tour) return;
    if (index + 1 >= tour.steps.length) get().stop();
    else get().go(index + 1);
  },
  prev: () => get().go(Math.max(0, get().index - 1)),
  togglePause: () => set({ paused: !get().paused }),
}));
