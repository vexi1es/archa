// Motion tokens (FRONTEND_BRIEF §7): ~120 ms hover/press, ~180 ms panels, ~600 ms map flights.
// Every JS animation checks "reduce motion"; CSS transitions are collapsed in index.css.
// The extra steps between those three come from the craft research and the judge's verdict (audit, 5 Dec).

/** Everything that appears or settles (≈ easeOutQuint). */
export const EASE_OUT: [number, number, number, number] = [0.22, 1, 0.36, 1];
/** Moves across the screen and stays: rows re-sorting, the patch card leaving, Prev/Next content. */
export const EASE_IN_OUT: [number, number, number, number] = [0.65, 0, 0.35, 1];
/** Leaves for good: dialog, menu, page overlay closing. Never use it for things that appear. */
export const EASE_EXIT: [number, number, number, number] = [0.4, 0, 1, 1];

/** seconds, for motion/react. hover / panel / fly are the brief's three; the others fill the gaps. */
export const DUR = {
  press: 0.1, // :active scale 0.97–0.98
  hover: 0.12, // colour, background, border on hover; bar colour
  small: 0.16, // tooltip, popover, menu
  panel: 0.18, // legend body, empty/error states, card content swap, row enter
  sheet: 0.24, // patch card slide-in, route change, export dialog
  data: 0.32, // one beat for one data change: bars, cause split, CountUp update, row re-sort
  page: 0.36, // first rise of the map screen blocks (once)
  fly: 0.6, // default camera move; patch and area flights use flightMs()
} as const;

/** Exits are ~30% shorter than entrances: leaving things need less attention. */
export function exitDur(d: number): number {
  return Math.round(d * 0.7 * 1000) / 1000;
}

/** Stagger only on a container's FIRST show: 30 ms a step, 150 ms at most. Updates move together (delay 0). */
export function stagger(i: number, step = 0.03, max = 0.15): number {
  return Math.min(Math.max(0, i) * step, max);
}

/** The one spring: every layoutId pill (map tabs, picture year, Year/Cause, nav). No bounce, interruptible. */
export const PILL = { type: 'spring', visualDuration: 0.22, bounce: 0 } as const;

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

/** MapLibre camera duration in ms: 600 by default, 0 when the user asked for less motion. */
export function flyMs(ms = 600): number {
  return prefersReducedMotion() ? 0 : ms;
}

/**
 * Camera duration in ms from the zoom change and the distance in "screens" (canvas centre to the target,
 * divided by the larger canvas side). 450–1000 ms, ~600–700 for a typical move; 0 with reduced motion.
 *   overview z6 → patch z15.5 (Δz 9.5) ≈ 1000;  next patch 3 screens away ≈ 700;  small hop ≈ 450–500.
 * The brief's ~600 ms stays the centre; only the long overview → patch trip gets up to 1 s.
 */
export function flightMs(dz: number, screens: number): number {
  if (prefersReducedMotion()) return 0;
  const ms = 400 + 60 * Math.abs(dz) + 150 * Math.log2(1 + Math.max(0, screens));
  return Math.round(Math.min(1000, Math.max(450, ms)));
}
