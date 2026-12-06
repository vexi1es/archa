// A small satellite picture of one patch for the Loss sites list: true-colour tiles from meta.layers cut around
// the patch, with its outline drawn the deck way (lime fill, dashed ink line). Plain <img> tiles in Web Mercator,
// no extra map instance. Tiles load only once the row scrolls near view.
import { memo, useMemo, useRef, useState, type RefObject } from 'react';
import { useInView } from 'motion/react';
import type * as GeoJSON from 'geojson';
import type { LayerInfo, PatchFeature } from '@/api/types';
import { geometryBBox } from '@/lib/geo';
import { tileUrl } from '@/map/layers';

const TILE = 256;
const worldX = (lon: number, z: number) => ((lon + 180) / 360) * TILE * 2 ** z;
const worldY = (lat: number, z: number) => {
  const s = Math.sin((Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI) / 180);
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * TILE * 2 ** z;
};

interface ThumbPlan {
  tiles: { key: string; src: string; left: number; top: number; size: number }[];
  path: string;
}

function rings(g: PatchFeature['geometry']): GeoJSON.Position[][] {
  if (g.type === 'Polygon') return g.coordinates;
  if (g.type === 'MultiPolygon') return g.coordinates.flat();
  return [];
}

/** Which tiles to draw and where, plus the outline as an SVG path, for a `size`-px square. */
function plan(f: PatchFeature, layer: LayerInfo, size: number): ThumbPlan | null {
  const g = f.geometry;
  if (!g || (g.type !== 'Polygon' && g.type !== 'MultiPolygon')) return null;
  const [w, s, e, n] = geometryBBox(g);
  if (![w, s, e, n].every(Number.isFinite)) return null;
  const span0 = Math.max(worldX(e, 0) - worldX(w, 0), worldY(s, 0) - worldY(n, 0), 1e-9);
  const zmax = Number.isFinite(layer.maxzoom) ? (layer.maxzoom as number) : 14;
  const zmin = Number.isFinite(layer.minzoom) ? (layer.minzoom as number) : 0;
  const target = size * 0.5; // the patch fills about half the picture: the rest is context
  // tiles drawn at half size stay sharp on 2× screens
  const z = Math.max(zmin, Math.min(zmax, Math.floor(Math.log2(target / (span0 * 0.5)))));
  const k = Math.min(1.6, Math.max(0.3, target / (span0 * 2 ** z)));
  const cx = (worldX(w, z) + worldX(e, z)) / 2;
  const cy = (worldY(n, z) + worldY(s, z)) / 2;
  const half = size / (2 * k);
  const x0 = cx - half;
  const y0 = cy - half;
  const template = tileUrl(layer.tiles);
  const max = 2 ** z;
  const tiles: ThumbPlan['tiles'] = [];
  for (let tx = Math.floor(x0 / TILE); tx <= Math.floor((cx + half) / TILE); tx++) {
    for (let ty = Math.floor(y0 / TILE); ty <= Math.floor((cy + half) / TILE); ty++) {
      if (tx < 0 || ty < 0 || tx >= max || ty >= max) continue;
      tiles.push({
        key: `${z}/${tx}/${ty}`,
        src: template.replace('{z}', String(z)).replace('{x}', String(tx)).replace('{y}', String(ty)),
        left: (tx * TILE - x0) * k,
        top: (ty * TILE - y0) * k,
        size: TILE * k,
      });
    }
  }
  const path = rings(g)
    .map(
      (ring) =>
        ring
          .map(([lon, lat], i) => `${i ? 'L' : 'M'}${((worldX(lon, z) - x0) * k).toFixed(1)} ${((worldY(lat, z) - y0) * k).toFixed(1)}`)
          .join('') + 'Z',
    )
    .join('');
  return { tiles, path };
}

export const PatchThumb = memo(function PatchThumb({
  f,
  layer,
  size = 48,
  root,
}: {
  f: PatchFeature;
  layer: LayerInfo | null;
  size?: number;
  /** the scrolling list: tiles load when the row is near it */
  root?: RefObject<Element | null>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const seen = useInView(ref, { root, once: true, margin: '160px 0px' });
  const p = useMemo(() => (layer ? plan(f, layer, size) : null), [f, layer, size]);
  const [failed, setFailed] = useState(0);

  return (
    <div
      ref={ref}
      // SPEC §2.8: 48 px thumbnail, rounded-md (8 px once the theme radii are snapped)
      className="relative shrink-0 overflow-hidden rounded-md bg-sage ring-1 ring-ink/10"
      style={{ width: size, height: size }}
      aria-hidden
    >
      {p && seen && failed < p.tiles.length
        ? p.tiles.map((t) => (
            <img
              key={t.key}
              src={t.src}
              alt=""
              draggable={false}
              decoding="async"
              onError={() => setFailed((x) => x + 1)}
              className="absolute max-w-none select-none"
              style={{ left: t.left, top: t.top, width: t.size, height: t.size }}
            />
          ))
        : null}
      {p ? (
        <svg className="absolute inset-0" width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
          <path d={p.path} fill="#c8f36a" fillOpacity={0.45} fillRule="evenodd" stroke="#f2f3ee" strokeOpacity={0.9} strokeWidth={3} strokeLinejoin="round" />
          <path d={p.path} fill="none" stroke="#0b0d0c" strokeWidth={1.4} strokeDasharray="3 2.2" strokeLinejoin="round" />
        </svg>
      ) : null}
    </div>
  );
});
