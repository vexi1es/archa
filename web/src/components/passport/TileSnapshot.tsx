// A still before/after picture for print: the server's true-colour XYZ tiles laid out as plain <img> elements
// around the site, with the outline drawn on top in SVG. No WebGL, so it prints on every browser.
import { useMemo } from 'react';
import type { AreaGeometry } from '@/lib/geo';
import { geometryBBox, polygonCentroid } from '@/lib/geo';

const T = 256;
const FRAME = 512; // world pixels shown at the chosen zoom

function project(lon: number, lat: number, z: number): [number, number] {
  const s = T * 2 ** z;
  const x = ((lon + 180) / 360) * s;
  const r = (lat * Math.PI) / 180;
  const y = ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * s;
  return [x, y];
}

export function pickZoom(g: AreaGeometry): number {
  const [w, s, e, n] = geometryBBox(g);
  for (let z = 16; z >= 11; z--) {
    const [x0, y0] = project(w, n, z);
    const [x1, y1] = project(e, s, z);
    if (Math.max(x1 - x0, y1 - y0) <= FRAME * 0.55) return z;
  }
  return 11;
}

export function TileSnapshot({ geometry, template, z, label }: { geometry: AreaGeometry; template: string; z: number; label: string }) {
  const { tiles, path } = useMemo(() => {
    const [lon, lat] = polygonCentroid(geometry);
    const [cx, cy] = project(lon, lat, z);
    const ox = cx - FRAME / 2;
    const oy = cy - FRAME / 2;
    const out: { key: string; src: string; left: number; top: number }[] = [];
    for (let tx = Math.floor(ox / T); tx <= Math.floor((ox + FRAME - 1) / T); tx++) {
      for (let ty = Math.floor(oy / T); ty <= Math.floor((oy + FRAME - 1) / T); ty++) {
        out.push({
          key: `${tx}-${ty}`,
          src: template.replace('{z}', String(z)).replace('{x}', String(tx)).replace('{y}', String(ty)),
          left: ((tx * T - ox) / FRAME) * 100,
          top: ((ty * T - oy) / FRAME) * 100,
        });
      }
    }
    const polys = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
    const d = polys
      .flatMap((rings) =>
        rings.map(
          (ring) =>
            ring
              .map(([x, y], i) => {
                const [px, py] = project(x, y, z);
                return `${i ? 'L' : 'M'}${(px - ox).toFixed(1)} ${(py - oy).toFixed(1)}`;
              })
              .join(' ') + 'Z',
        ),
      )
      .join(' ');
    return { tiles: out, path: d };
  }, [geometry, template, z]);

  return (
    <div role="img" aria-label={label} className="relative aspect-square w-full overflow-hidden rounded-xl bg-sage-2">
      {tiles.map((t) => (
        <img
          key={t.key}
          src={t.src}
          alt=""
          draggable={false}
          className="absolute max-w-none select-none"
          style={{ left: `${t.left}%`, top: `${t.top}%`, width: '50%', height: '50%', imageRendering: 'pixelated' }}
        />
      ))}
      <svg viewBox={`0 0 ${FRAME} ${FRAME}`} className="absolute inset-0 size-full">
        <path d={path} fill="none" stroke="#0b0d0c" strokeWidth={5} strokeOpacity={0.45} />
        <path d={path} fill="rgb(200 243 106 / 0.12)" stroke="#c8f36a" strokeWidth={2.5} strokeDasharray="7 5" />
      </svg>
    </div>
  );
}
