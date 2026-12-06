// A calm note when part of the picture under the current view is not in the tile cache and the server cannot
// fetch it (offline mode, or Earth Engine unreachable). Asks the server which of the visible tiles exist on disk.
// It lives in the map's note stack (MapChrome, top left under the layer tabs) with the other notes, so notes
// stack instead of overlapping: one short line, the long explanation in its tooltip.
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { ImageOff } from 'lucide-react';
import type { Map as MlMap } from 'maplibre-gl';
import { useMeta } from '@/api/client';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { DUR, EASE_EXIT, EASE_OUT } from '@/lib/motion';
import { defaultBasemap, isBasemap, OVERLAY_MAXZOOM, PICTURE_MAXZOOM } from '@/map/layers';
import { useMapInstance } from '@/map/mapRef';
import { useView } from '@/map/viewStore';
import { useUi } from '@/store/ui';

/** id of the map's note stack (rendered by MapChrome; `data-map-notes` on the same element). Notes portal into it:
 *  latest-check chip, picture note, the empty-map message, the drawing hint, top to bottom. */
export const MAP_NOTES_ID = 'map-notes';

/** The one look of a note in the stack (SPEC §4 C2): 28 px tall, elev-1, 12 px text, 14 px icon (`size-3.5`). */
export const MAP_NOTE = 'pointer-events-auto flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-lg elev-1 px-2.5 text-caption text-ink-2';

/** The note stack element once it is in the page; follows it if the map chrome mounts again. */
export function useMapNotes(): HTMLElement | null {
  const [el, setEl] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const find = () => {
      const n = document.getElementById(MAP_NOTES_ID);
      setEl((prev) => (prev === n ? prev : n));
    };
    find();
    const mo = new MutationObserver(find);
    mo.observe(document.body, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, []);
  return el;
}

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
  // while drawing, the drawing hint is the only note
  const drawing = useUi((s) => s.drawing);
  const terrain = useView((s) => s.terrain3d);
  const hires = useView((s) => s.hires);
  const slot = useMapNotes();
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

  if (!slot) return null;
  // short line in the stack, the plain explanation in the tooltip (lead decision 06:55; no "cached", no "exact")
  const what = gap?.layer === 'terrain' ? 'relief' : gap?.layer.startsWith('truecolor') ? 'picture' : 'layer picture';
  const whose = what === 'relief' ? 'Relief' : what === 'picture' ? 'Satellite picture' : "This layer's picture";
  return createPortal(
    <AnimatePresence>
      {gap && !drawing ? (
        <Tooltip key="missing">
          <TooltipTrigger asChild>
            <motion.div
              role="status"
              tabIndex={0}
              data-map-note="picture"
              // first in the stack after the latest-check chip, whatever order the notes mounted in
              style={{ order: -1 }}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1, transition: { duration: DUR.small, ease: EASE_OUT } }}
              exit={{ opacity: 0, transition: { duration: 0.11, ease: EASE_EXIT } }}
              className={`${MAP_NOTE} cursor-default outline-none focus-visible:ring-2 focus-visible:ring-ring`}
            >
              <ImageOff className="size-3.5 shrink-0 text-ink-3" aria-hidden />
              <span className="line min-w-0">No {what} at this zoom</span>
            </motion.div>
          </TooltipTrigger>
          <TooltipContent side="bottom" align="start" className="max-w-[280px]">
            {whose} not available at this zoom. Sites and outlines are unaffected.
          </TooltipContent>
        </Tooltip>
      ) : null}
    </AnimatePresence>,
    slot,
  );
}
