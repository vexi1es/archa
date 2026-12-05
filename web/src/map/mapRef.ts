// The one MapLibre instance of the Map screen, for components outside MapView
// (drawing, export "current view", card "Zoom"). null while the map is not mounted.
import type { Map as MlMap } from 'maplibre-gl';
import { create } from 'zustand';

interface MapStore {
  map: MlMap | null;
  /** true after the style and our sources/layers are added */
  ready: boolean;
  setMap(map: MlMap | null): void;
  setReady(ready: boolean): void;
}

export const useMapStore = create<MapStore>()((set) => ({
  map: null,
  ready: false,
  setMap: (map) => set({ map, ready: false }),
  setReady: (ready) => set({ ready }),
}));

export const useMapInstance = () => useMapStore((s) => (s.ready ? s.map : null));
