// Place names for orientation: towns, reservoirs, villages and peaks inside the two districts, from the OSM
// snapshot the repository ships (/api/places), so they work offline. Drawn as small HTML labels (MapLibre text
// would need glyph files from the internet); in 3D they sit on the terrain. Which ones show depends on the zoom.
import { useEffect } from 'react';
import { Marker } from 'maplibre-gl';
import { useQuery } from '@tanstack/react-query';
import type * as GeoJSON from 'geojson';
import { useMapInstance } from '@/map/mapRef';
import './places.css';

type Place = { name: string; kind: 'town' | 'village' | 'peak' | 'reservoir'; ele?: number };

/** the zoom from which each kind is named */
const MIN_ZOOM: Record<Place['kind'], number> = { town: 7.6, reservoir: 8.6, village: 11.4, peak: 12 };

export function PlaceLabels() {
  const map = useMapInstance();
  const q = useQuery({
    queryKey: ['places'],
    queryFn: async () => {
      const r = await fetch('/api/places');
      if (!r.ok) return null;
      return (await r.json()) as GeoJSON.FeatureCollection<GeoJSON.Point, Place>;
    },
    staleTime: Infinity,
    retry: false,
  });

  useEffect(() => {
    if (!map || !q.data?.features.length) return;
    const seen = new Set<string>();
    const markers: { m: Marker; kind: Place['kind']; el: HTMLElement }[] = [];
    for (const f of q.data.features) {
      const p = f.properties;
      const key = `${p.kind}:${p.name}`;
      if (seen.has(key)) continue; // a reservoir can come as several OSM objects
      seen.add(key);
      // MapLibre sets the marker element's own opacity (terrain occlusion), so the label fades on a child
      const box = document.createElement('div');
      box.className = 'archa-place-box';
      box.setAttribute('aria-hidden', 'true');
      const el = document.createElement('span');
      el.className = `archa-place archa-place-${p.kind}`;
      el.textContent = p.kind === 'peak' ? `${p.name}${p.ele ? ` ${p.ele.toLocaleString('en-US')} m` : ''}` : p.name;
      box.appendChild(el);
      const m = new Marker({ element: box, anchor: p.kind === 'peak' ? 'bottom' : 'center' })
        .setLngLat(f.geometry.coordinates as [number, number])
        .addTo(map);
      markers.push({ m, kind: p.kind, el });
    }
    // by zoom; in 3D also not near the horizon (far labels pile up there) nor under the map's top controls
    let raf = 0;
    const update = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const z = map.getZoom();
        const pitched = map.getPitch() > 25;
        const h = map.getContainer().clientHeight;
        const top = pitched ? Math.max(70, h * 0.22) : 56;
        for (const x of markers) {
          let on = z >= MIN_ZOOM[x.kind];
          if (on) {
            const pt = map.project(x.m.getLngLat());
            on = pt.y > top;
          }
          if (on !== x.el.classList.contains('is-shown')) x.el.classList.toggle('is-shown', on);
        }
      });
    };
    update();
    map.on('move', update);
    return () => {
      cancelAnimationFrame(raf);
      map.off('move', update);
      for (const x of markers) x.m.remove();
    };
  }, [map, q.data]);

  return null;
}
