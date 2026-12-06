// Map-only view state that the rest of the app does not need: 3D terrain, the before/after swipe, the year
// player, the validation-points layer and the optional high-resolution picture. Kept apart from store/ui.ts.
import { create } from 'zustand';

export interface ViewState {
  /** terrain + hillshade, pitched camera */
  terrain3d: boolean;
  /** before/after swipe: handle position 0–1 across the map, null = off */
  compare: number | null;
  /** the year bars are playing (years add up one by one) */
  playing: boolean;
  /** validation points drawn on the map */
  points: boolean;
  /** the high-resolution picture (only when the server offers one) instead of Sentinel-2 */
  hires: boolean;
  /** the tour drives the camera: user-facing flights (card "fly to") stand back */
  touring: boolean;
  /** the tour caption sits under a short map (a laptop window), not over its bottom: the map needs no room for it */
  tourDocked: boolean;
  /** the tour is playing the years: the list holds still like during the play button */
  tourPlaying: boolean;
  /** cross-fade time for a change of the visible raster (tour step `xfade_ms`; 600 by default) */
  xfadeMs: number;
  set3d(on: boolean): void;
  setCompare(v: number | null): void;
  setPlaying(on: boolean): void;
  setPoints(on: boolean): void;
  setHires(on: boolean): void;
  setTouring(on: boolean): void;
  setTourDocked(on: boolean): void;
  setTourPlaying(on: boolean): void;
  setXfadeMs(ms: number): void;
}

export const useView = create<ViewState>()((set) => ({
  terrain3d: false,
  compare: null,
  playing: false,
  points: false,
  hires: false,
  touring: false,
  tourDocked: false,
  tourPlaying: false,
  xfadeMs: 600,
  set3d: (terrain3d) => set({ terrain3d }),
  setCompare: (compare) => set({ compare: compare === null ? null : Math.min(0.98, Math.max(0.02, compare)) }),
  setPlaying: (playing) => set({ playing }),
  setPoints: (points) => set({ points }),
  setHires: (hires) => set({ hires }),
  setTouring: (touring) => set({ touring }),
  setTourDocked: (tourDocked) => set((s) => (s.tourDocked === tourDocked ? s : { tourDocked })),
  setTourPlaying: (tourPlaying) => set({ tourPlaying }),
  setXfadeMs: (xfadeMs) => set({ xfadeMs }),
}));
