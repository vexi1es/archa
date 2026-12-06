// One tap to the other district: the map opens on Bostanlyk (201 of the 226 sites); this small card, with a
// thumbnail of the other district's picture from the tile cache, flies the camera to Zaamin and back. Camera only:
// the filters, the headline and the list stay as they are. Hidden while an area is chosen, while drawing, in a tour.
// It is one row of MapChrome's note stack ([data-map-notes], under the layer tabs), so it never covers the other
// notes; without the stack it keeps its own spot there.
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowUpRight } from 'lucide-react';
import { useMeta } from '@/api/client';
import { formatInt } from '@/lib/format';
import { geometryBBox, type BBox } from '@/lib/geo';
import { DUR, EASE_EXIT, EASE_OUT } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useSelection } from '@/lib/useSelection';
import { defaultBasemap, tileUrl } from '@/map/layers';
import { useMapInstance, useMapNotesNode } from '@/map/mapRef';
import { FRAME_PADDING, moveCamera } from '@/map/view';
import { useView } from '@/map/viewStore';
import { useUi } from '@/store/ui';

const THUMB_Z = 9;

function thumbTile(tpl: string, b: BBox): string {
  const lon = (b[0] + b[2]) / 2;
  const lat = (b[1] + b[3]) / 2;
  const n = 2 ** THUMB_Z;
  const x = Math.floor(((lon + 180) / 360) * n);
  const y = Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n);
  return tileUrl(tpl).replace('{z}', String(THUMB_Z)).replace('{x}', String(x)).replace('{y}', String(y));
}

export function DistrictJump() {
  const map = useMapInstance();
  const meta = useMeta().data;
  const sel = useSelection();
  const area = useUi((s) => s.area);
  const drawing = useUi((s) => s.drawing);
  const touring = useView((s) => s.touring);
  const [inside, setInside] = useState<string | null>(null);

  const districts = useMemo(
    () =>
      (meta?.districts.features ?? [])
        .filter((f) => f.geometry && typeof f.properties?.name === 'string')
        .map((f) => ({ name: f.properties!.name as string, bbox: geometryBBox(f.geometry!) })),
    [meta],
  );

  // which district the camera looks at
  useEffect(() => {
    if (!map || !districts.length) return;
    const where = () => {
      const c = map.getCenter();
      const d = districts.find((x) => c.lng >= x.bbox[0] && c.lng <= x.bbox[2] && c.lat >= x.bbox[1] && c.lat <= x.bbox[3]);
      setInside(d?.name ?? null);
    };
    where();
    map.on('moveend', where);
    return () => {
      map.off('moveend', where);
    };
  }, [map, districts]);

  const target = districts.length === 2 && inside ? districts.find((d) => d.name !== inside) : null;
  const count = target ? sel.features.filter((f) => f.properties.district === target.name).length : 0;
  const base = meta?.layers.find((l) => l.id === (defaultBasemap(meta) ?? ''));
  const show = !!target && !!map && !area && !drawing && !touring;
  const notes = useMapNotesNode();

  const card = (
    <AnimatePresence>
      {show && target ? (
        <motion.button
          key={target.name}
          type="button"
          data-tour="district-jump"
          data-map-note="district-jump"
          onClick={() => moveCamera(map!, target.bbox, FRAME_PADDING)}
          initial={{ opacity: 0, y: -4 }}
          animate={{ opacity: 1, y: 0, transition: { duration: DUR.small, ease: EASE_OUT } }}
          exit={{ opacity: 0, transition: { duration: 0.11, ease: EASE_EXIT } }}
          // a note of the stack (SPEC §4 C2: h-7, elev-1, rounded-lg, 12 px text, icon 14), no blur
          className={cn(
            'pointer-events-auto flex h-7 items-center gap-1.5 rounded-lg border border-ink/10 bg-paper/94 py-0.5 pr-2 pl-0.5 text-left text-[12px] leading-4 font-medium text-ink-2 shadow-[0_1px_2px_rgb(11_13_12/0.06),0_4px_12px_rgb(11_13_12/0.08)] transition-colors duration-[120ms] ease-out hover:bg-sage',
            !notes && 'absolute top-[60px] left-3 z-10',
          )}
          aria-label={`Show ${target.name}, ${count} sites`}
        >
          <span className="size-6 shrink-0 overflow-hidden rounded-md bg-sage-2">
            {base ? <img src={thumbTile(base.tiles, target.bbox)} alt="" className="size-full scale-150 object-cover" draggable={false} /> : null}
          </span>
          <span className="font-semibold whitespace-nowrap text-ink">{target.name}</span>
          <span className="num whitespace-nowrap text-ink-3">
            {formatInt(count)} {count === 1 ? 'site' : 'sites'}
          </span>
          <ArrowUpRight className="size-3.5 shrink-0 text-forest" aria-hidden />
        </motion.button>
      ) : null}
    </AnimatePresence>
  );
  return notes ? createPortal(card, notes) : card;
}
