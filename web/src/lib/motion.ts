// Motion tokens (FRONTEND_BRIEF §7): ~120 ms hover/press, ~180 ms panels, ~600 ms map flights.
// Every JS animation checks "reduce motion"; CSS transitions are collapsed in index.css.

export const EASE_OUT: [number, number, number, number] = [0.22, 1, 0.36, 1];

/** seconds, for motion/react */
export const DUR = { hover: 0.12, panel: 0.18, fly: 0.6 } as const;

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

/** MapLibre camera duration in ms: 600 by default, 0 when the user asked for less motion. */
export function flyMs(ms = 600): number {
  return prefersReducedMotion() ? 0 : ms;
}
