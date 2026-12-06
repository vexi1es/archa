// 3D view: MapLibre terrain plus a hillshade from the open AWS Terrain Tiles (Terrarium), which our server
// proxies and caches on disk, so 3D works offline once warmed. Also the optional high-resolution picture.
import { useEffect } from 'react';
import type { Map as MlMap } from 'maplibre-gl';
import type { Meta } from '@/api/types';
import { linkOwnsCamera, SITE_PITCH } from '@/lib/permalink';
import { flyMs } from '@/lib/motion';
import { tileUrl } from '@/map/layers';
import { whenStyleReady } from '@/map/view';
import { useView } from '@/map/viewStore';
import { useUi } from '@/store/ui';

export const TERRAIN_EXAGGERATION = 1.3;
const BEFORE = 'protected-fill'; // hillshade and the high-res picture go under the outlines and sites

export function addTerrainSources(map: MlMap, meta: Meta): void {
  const t = meta.terrain;
  if (!t || map.getSource('dem')) return;
  const src = {
    type: 'raster-dem' as const,
    tiles: [tileUrl(t.tiles)],
    tileSize: t.tileSize || 256,
    encoding: t.encoding,
    maxzoom: t.maxzoom,
    attribution: t.attribution,
  };
  map.addSource('dem', src);
  const { attribution: _, ...shade } = src;
  map.addSource('dem-shade', shade); // MapLibre advises a separate source for hillshade
}

export function addHillshade(map: MlMap): void {
  if (!map.getSource('dem-shade') || map.getLayer('hillshade')) return;
  map.addLayer(
    {
      id: 'hillshade',
      type: 'hillshade',
      source: 'dem-shade',
      // 2D: only where the relief shows (around the districts at overview zooms; close in the pictures cover it
      // and preparing many DEM tiles at once cost long frames during flights); 3D lifts the limit
      maxzoom: RELIEF_2D_MAXZOOM,
      paint: {
        // the ground of the whole map: relief everywhere, under the pictures (which cover it inside the districts)
        'hillshade-exaggeration': RELIEF_2D,
        'hillshade-shadow-color': '#1d4738',
        'hillshade-highlight-color': '#fafaf6',
        'hillshade-accent-color': '#2e5a48',
      },
    },
    firstRaster(map),
  );
}

const RELIEF_2D = 0.4;
const RELIEF_2D_MAXZOOM = 12.5;
const RELIEF_3D = 0.3;

/** The first raster layer (pictures, overlays): the 2D relief goes under it. */
function firstRaster(map: MlMap): string | undefined {
  return map.getStyle().layers.find((l) => l.type === 'raster')?.id ?? (map.getLayer(BEFORE) ? BEFORE : undefined);
}

export function addHires(map: MlMap, meta: Meta): void {
  const h = meta.hires;
  if (!h || map.getSource('hires')) return;
  map.addSource('hires', { type: 'raster', tiles: [h.tiles], tileSize: 256, maxzoom: h.maxzoom, attribution: h.attribution });
  map.addLayer(
    { id: 'r-hires', type: 'raster', source: 'hires', layout: { visibility: 'none' }, paint: { 'raster-fade-duration': 200 } },
    map.getLayer('hillshade') ? 'hillshade' : map.getLayer(BEFORE) ? BEFORE : undefined,
  );
}

/** Applies the 3D toggle and the high-res picture toggle to the map. */
export function useTerrain(map: MlMap | null, ready: boolean, meta: Meta | undefined): void {
  const on = useView((s) => s.terrain3d);
  const hires = useView((s) => s.hires);

  useEffect(() => {
    if (!map || !ready || !meta) return;
    // guarded: added after `ready`, so MapLibre may be rebuilding its style right now (view.ts whenStyleReady)
    whenStyleReady(map, () => {
      addTerrainSources(map, meta);
      addHillshade(map);
      addHires(map, meta);
    });
  }, [map, ready, meta]);

  useEffect(() => {
    if (!map || !ready || !map.getSource('dem')) return;
    // Terrain is switched on only when the camera rests: enabling it during a flight (the tour's step to a 3D
    // card) cost a 0.8 s frame. The flight itself already carries the pitch; the relief rises when it lands.
    if (on && map.isMoving()) {
      let done = false;
      const land = () => {
        if (done || !useView.getState().terrain3d) return;
        done = true;
        map.setTerrain({ source: 'dem', exaggeration: TERRAIN_EXAGGERATION });
      };
      map.once('moveend', land);
      window.setTimeout(land, 4000); // a flight that never ends (interrupted): relief anyway
    } else map.setTerrain(on ? { source: 'dem', exaggeration: TERRAIN_EXAGGERATION } : null);
    if (map.getLayer('hillshade')) {
      // 2D: under the pictures (the ground around the districts); 3D: over them, to model the slopes
      map.moveLayer('hillshade', on ? (map.getLayer(BEFORE) ? BEFORE : undefined) : firstRaster(map));
      map.setPaintProperty('hillshade', 'hillshade-exaggeration', on ? RELIEF_3D : RELIEF_2D);
      map.setLayerZoomRange('hillshade', 0, on ? 24 : RELIEF_2D_MAXZOOM);
    }
    try {
      map.setSky(
        on
          ? {
              'sky-color': '#bcd3dc',
              'horizon-color': '#eef1e9',
              'fog-color': '#e3e9e0',
              'sky-horizon-blend': 0.6,
              'horizon-fog-blend': 0.6,
              'fog-ground-blend': 0.85,
            }
          : {},
      );
    } catch {
      // older MapLibre without sky: the 3D view still works
    }
    if (on) {
      map.dragRotate.enable();
      map.touchPitch.enable();
      map.touchZoomRotate.enableRotation();
    } else {
      map.dragRotate.disable();
      map.touchPitch.disable();
      map.touchZoomRotate.disableRotation();
    }
    if (linkOwnsCamera()) return; // a link or the tour sets the camera itself
    if (linkOwnsCamera()) return; // a link or the tour sets the camera itself
    const selected = useUi.getState().selectedId;
    if (on && selected) {
      useUi.getState().focusPatch(selected); // MapView flies to the open site, pitched
      return;
    }
    if (on && map.getPitch() < 10) map.easeTo({ pitch: SITE_PITCH - 5, bearing: -15, duration: flyMs(1400), essential: true });
    if (!on && (map.getPitch() > 0 || map.getBearing() !== 0)) map.easeTo({ pitch: 0, bearing: 0, duration: flyMs(900), essential: true });
  }, [map, ready, on]);

  useEffect(() => {
    if (!map || !ready || !map.getLayer('r-hires')) return;
    map.setLayoutProperty('r-hires', 'visibility', hires ? 'visible' : 'none');
  }, [map, ready, hires]);
}
