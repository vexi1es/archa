// Tour mode state: the steps of /tour.json (or /<name>.json), where we are, and the pause. The clock and the
// camera live in TourPlayer. Grammar and schema: NIGHT/tour_contract.md.
import { create } from 'zustand';

export interface TourStep {
  id: string;
  url: string;
  caption: string;
  ms: number;
  fly_ms?: number;
  action?: 'play_years' | 'compare_sweep';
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
  /** bumped on every (re)start of a step, so the player restarts its clock even on the same index */
  run: number;
  error: string | null;
  start(name?: string, index?: number): Promise<void>;
  stop(): void;
  go(index: number): void;
  next(): void;
  prev(): void;
  togglePause(): void;
}

const clampMs = (x: unknown, d: number) => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : d);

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
        action: s.action === 'play_years' || s.action === 'compare_sweep' ? s.action : undefined,
      };
    });
  return { version: Number(raw.version) || 1, title: raw.title, steps };
}

export const useTour = create<TourState>()((set, get) => ({
  active: false,
  tour: null,
  index: 0,
  paused: false,
  run: 0,
  error: null,
  start: async (name = 'tour', index = 0) => {
    try {
      const file = /^[\w-]+$/.test(name) ? name : 'tour';
      const r = await fetch(`/${file}.json`, { cache: 'no-store' });
      if (!r.ok) throw new Error(`/${file}.json: ${r.status}`);
      const tour = clean(await r.json());
      if (!tour.steps.length) throw new Error('the tour has no steps');
      set({ active: true, tour, index: Math.min(Math.max(0, index), tour.steps.length - 1), paused: false, run: get().run + 1, error: null });
    } catch (e) {
      set({ active: false, error: e instanceof Error ? e.message : String(e) });
    }
  },
  stop: () => set({ active: false, paused: false }),
  go: (index) => {
    const n = get().tour?.steps.length ?? 0;
    if (index < 0 || index >= n) return;
    set({ index, run: get().run + 1 });
  },
  next: () => {
    const { index, tour } = get();
    if (!tour) return;
    if (index + 1 >= tour.steps.length) set({ active: false, paused: false });
    else get().go(index + 1);
  },
  prev: () => get().go(Math.max(0, get().index - 1)),
  togglePause: () => set({ paused: !get().paused }),
}));
