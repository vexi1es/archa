// A calm note when part of the picture under the current view is not in the tile cache and the server cannot
// fetch it (offline mode, or Earth Engine unreachable). Asks the server which of the visible tiles exist on disk.
import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ImageOff } from 'lucide-react';
import type { Map as MlMap } from 'maplibre-gl';
import { useMeta } from '@/api/client';
import { DUR, EASE_OUT } from '@/lib/motion';
import { defaultBasemap, isBasemap, OVERLAY_MAXZOOM, PICTURE_MAXZOOM } from '@/map/layers';
import { useMapInstance } from '@/map/mapRef';
import { useView } from '@/map/viewStore';
import { useUi } from '@/store/ui';

interface Check {
  layer: string;
  missing: number;
  total: number;
}

function visibleTiles(map: MlMap, maxzoom: number, bounds: number[] | undefined): number[][] {
  // MapLibre draws 256-px tiles one zoom level deeper than the map zoom
  const z = Math.max(0, Math.min(maxzoom, Math.round(map.getZoom() + 1)));
  const v = map.getBounds();
  const [bw, bs, be, bn] = bounds?.length === 4 ? bounds : [-180, -85, 180, 85];
  // only inside the layer's bounds: MapLibre never asks for tiles outside them
  const b = {
    getWest: () => Math.max(v.getWest(), bw),
    getEast: () => Math.min(v.getEast(), be),
    getSouth: () => Math.max(v.getSouth(), bs),
    getNorth: () => Math.min(v.getNorth(), bn),
  };
  if (b.getWest() >= b.getEast() || b.getSouth() >= b.getNorth()) return [];
  const n = 2 ** z;
  const tx = (lon: number) => Math.floor(((lon + 180) / 360) * n);
  const ty = (lat: number) => Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n);
  const x0 = Math.max(0, tx(b.getWest()));
  const x1 = Math.min(n - 1, tx(b.getEast()));
  const y0 = Math.max(0, ty(Math.min(85, b.getNorth())));
  const y1 = Math.min(n - 1, ty(Math.max(-85, b.getSouth())));
  const out: number[][] = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) if (out.length < 400) out.push([z, x, y]);
  return out;
}

export function MissingTiles() {
  const map = useMapInstance();
  const meta = useMeta().data;
  const basemapPref = useUi((s) => s.basemap);
  const overlays = useUi((s) => s.overlays);
  const terrain = useView((s) => s.terrain3d);
  const hires = useView((s) => s.hires);
  const [gap, setGap] = useState<Check | null>(null);

  useEffect(() => {
    if (!map || !meta) return;
    const bounds = meta.layers[0]?.bounds as number[] | undefined;
    const layers: { id: string; maxzoom: number }[] = [];
    const base = basemapPref ?? defaultBasemap(meta);
    if (base && !hires) layers.push({ id: base, maxzoom: PICTURE_MAXZOOM });
    const ov = meta.layers.find((l) => !isBasemap(l) && overlays[l.id]);
    if (ov) layers.push({ id: ov.id, maxzoom: OVERLAY_MAXZOOM });
    if (terrain && meta.terrain) layers.push({ id: 'terrain', maxzoom: meta.terrain.maxzoom });
    let t = 0;
    let alive = true;
    const run = async () => {
      // only the study area has pictures: outside the layer bounds nothing is expected
      const results: Check[] = [];
      for (const l of layers) {
        try {
          const r = await fetch('/api/tiles/missing', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ layer: l.id, tiles: visibleTiles(map, l.maxzoom, bounds) }),
          });
          if (!r.ok) continue;
          const d = (await r.json()) as Check & { live: boolean };
          if (!d.live && d.missing > 0) results.push(d);
        } catch {
          // the note is a courtesy: never an error of its own
        }
      }
      if (alive) setGap(results.sort((a, b) => b.missing / b.total - a.missing / a.total)[0] ?? null);
    };
    const later = () => {
      window.clearTimeout(t);
      t = window.setTimeout(() => void run(), 500);
    };
    later();
    map.on('moveend', later);
    return () => {
      alive = false;
      window.clearTimeout(t);
      map.off('moveend', later);
    };
  }, [map, meta, basemapPref, overlays, terrain, hires]);

  const what = gap?.layer === 'terrain' ? 'Relief' : gap?.layer.startsWith('truecolor') ? 'Picture' : 'This layer';
  return (
    <AnimatePresence>
      {gap ? (
        <motion.div
          key="missing"
          role="status"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 6 }}
          transition={{ duration: DUR.panel, ease: EASE_OUT }}
          className="pointer-events-none absolute top-[60px] left-1/2 z-20 flex max-w-[calc(100%-6rem)] -translate-x-1/2 items-center gap-2 rounded-full border bg-paper/95 px-3 py-1.5 text-[12.5px] text-ink-2 shadow-[0_6px_18px_-10px_rgb(11_13_12/0.35)] backdrop-blur-md"
        >
          <ImageOff className="size-3.5 shrink-0 text-ink-3" aria-hidden />
          <span className="line min-w-0">
            <span className="font-semibold text-ink">{what} not cached here</span> for this zoom; sites and outlines are still exact
          </span>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
