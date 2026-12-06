// The one MapLibre instance of the Map screen, for components outside MapView
// (drawing, export "current view", card "Zoom"). null while the map is not mounted.
import { useEffect, useState } from 'react';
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
    (window as unknown as { __map?: MlMap | null }).__map = map; // for debugging and the performance scripts
    set({ map, ready: false });
  },
  setReady: (ready) => set({ ready }),
}));

export const useMapInstance = () => useMapStore((s) => (s.ready ? s.map : null));

/**
 * The map's note stack (`[data-map-notes]`, MapChrome: under the layer tabs, left), so notes drawn outside
 * MapChrome (the empty message, the drawing hint) portal into it and never overlap the other notes.
 * null until it mounts (it may mount after the caller): the caller then keeps its own spot.
 */
export function useMapNotesNode(): HTMLElement | null {
  const [node, setNode] = useState<HTMLElement | null>(null);
  useEffect(() => {
    let current: HTMLElement | null = null;
    const find = () => {
      if (current?.isConnected) return;
      current = document.querySelector<HTMLElement>('[data-map-notes]');
      setNode(current);
    };
    find();
    const mo = new MutationObserver(find);
    mo.observe(document.body, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, []);
  return node;
}
