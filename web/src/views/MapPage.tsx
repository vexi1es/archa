// Map screen (brief §3.1, reference layout in the deck's look, slide 06):
//   header — where, how much forest was lost and when, Area and Export;
//   left   — the map card (layer tabs, picture year, zoom, legend, caption) and, under it, forest 2018 → 2025
//            with loss by year (the period filter);
//   right  — presumed causes (the cause filter) and "Sites to check"; the site card opens over them.
// Grid (SPEC §2.3): gutter 24 px (32 from 1600 px wide), one gap 16 px (20 from 1600) on both axes; the right column
// keeps its width (352, 420 from 1536) and the map takes the rest. Measured: 1280×720 map 653×402, 1920×1080 1169×721.
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { ExportDialog } from '@/components/ExportDialog';
import { ForestTimeline } from '@/components/mapscreen/ForestTimeline';
import { MapChrome } from '@/components/mapscreen/MapChrome';
import { MapHeader } from '@/components/mapscreen/MapHeader';
import { SidePanel } from '@/components/mapscreen/SidePanel';
import { useUi } from '@/store/ui';
// terra-draw loads the first time someone draws an area
const DrawController = lazy(() => import('@/map/DrawController').then((m) => ({ default: m.DrawController })));
import { MapView } from '@/map/MapView';
import { DUR, EASE_OUT, stagger } from '@/lib/motion';

/** The blocks rise once, on first mount: the page stays mounted under the other routes, and filter changes
 *  never change these props, so it does not re-run. SPEC §3 `page`: 360 ms, 30 ms stagger steps; with reduced
 *  motion a short fade only (no rise, no stagger). */
const rise = (i: number, reduce: boolean) =>
  reduce
    ? { initial: { opacity: 0 }, animate: { opacity: 1 }, transition: { duration: DUR.small, ease: EASE_OUT } }
    : {
        initial: { opacity: 0, y: 8 },
        animate: { opacity: 1, y: 0 },
        transition: { duration: DUR.page, ease: EASE_OUT, delay: stagger(i) },
      };

export default function MapPage({ active }: { active: boolean }) {
  const frameRef = useRef<HTMLElement>(null);
  const reduce = !!useReducedMotion();

  // SPEC §2.3: page gutter 24 px (32 from 1600 px); one layout gap, 16 px (20 from 1600 px), on both axes:
  // header ↔ map, map ↔ right column, map ↔ bottom strip.
  return (
    <div className="absolute inset-0 flex min-h-0 flex-col gap-4 p-6 max-lg:static max-lg:px-4 min-[1600px]:gap-5 min-[1600px]:p-8">
      <motion.div {...rise(0, reduce)}>
        <MapHeader />
      </motion.div>

      <div className="grid min-h-0 flex-1 gap-4 max-lg:flex max-lg:flex-col lg:grid-cols-[minmax(0,1fr)_352px] 2xl:grid-cols-[minmax(0,1fr)_420px] min-[1600px]:gap-5">
        <div className="flex min-h-0 min-w-0 flex-col gap-4 min-[1600px]:gap-5">
          <motion.section
            ref={frameRef}
            aria-label="Map and layers"
            // a page card like its neighbours (SPEC §2.5 elev-0): a hairline, no drop shadow; the ring draws the
            // hairline without taking layout room, so the chrome's 12 px insets stay exact
            className="archa-frame relative isolate min-h-[320px] flex-1 overflow-hidden rounded-3xl bg-sage ring-1 ring-line max-lg:h-[62vh] max-lg:flex-none"
            {...rise(1, reduce)}
          >
            <MapView active={active} />
            <MapChrome frameRef={frameRef} />
            <LazyDraw />
          </motion.section>
          <motion.div {...rise(3, reduce)}>
            <ForestTimeline />
          </motion.div>
        </div>

        <motion.div className="flex min-h-0 flex-col" {...rise(2, reduce)}>
          <SidePanel />
        </motion.div>
      </div>

      <ExportDialog />
    </div>
  );
}

/** Mounts the drawing tool once drawing has started (and keeps it, so the drawn area stays editable). */
function LazyDraw() {
  const drawing = useUi((s) => s.drawing);
  const [used, setUsed] = useState(false);
  useEffect(() => {
    if (drawing) setUsed(true);
  }, [drawing]);
  return used || drawing ? (
    <Suspense fallback={null}>
      <DrawController />
    </Suspense>
  ) : null;
}
