// The one MapLibre instance of the Map screen, for components outside MapView
// (drawing, export "current view", card "Zoom"). null while the map is not mounted.
import type { Map as MlMap } from 'maplibre-gl';
import { create } from 'zustand';
import type { AreaGeometry } from '@/lib/geo';

interface MapStore {
  map: MlMap | null;
  /** true after the style and our sources/layers are added */
  ready: boolean;
  /** outline of a site by id (set by MapView once the patches are loaded), for code that frames a site */
  patchGeometry: ((id: string) => AreaGeometry | undefined) | null;
  /** properties of a site by id (northness for the 3D camera, …) */
  patchProps: ((id: string) => { northness?: number | null } | undefined) | null;
  setMap(map: MlMap | null): void;
  setReady(ready: boolean): void;
}

export const useMapStore = create<MapStore>()((set) => ({
  map: null,
  ready: false,
  patchGeometry: null,
  patchProps: null,
  setMap: (map) => {
    if (import.meta.env.DEV) (window as unknown as { __map?: MlMap | null }).__map = map; // for debugging only
    set({ map, ready: false });
  },
  setReady: (ready) => set({ ready }),
}));

export const useMapInstance = () => useMapStore((s) => (s.ready ? s.map : null));
