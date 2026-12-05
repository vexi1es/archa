// Map screen (brief §3.1, reference layout in the deck's look, slide 06):
//   header — where, how much forest was lost and when, Area and Export;
//   left   — the map card (layer tabs, picture year, zoom, legend, caption) and, under it, forest 2018 → 2025
//            with loss by year (the period filter);
//   right  — presumed causes (the cause filter) and "Check these first" (Loss sites); a patch card slides over them.
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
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
 *  never change these props, so it does not re-run. */
const rise = (i: number) => ({
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: DUR.page, ease: EASE_OUT, delay: stagger(i, 0.04) },
});

export default function MapPage({ active }: { active: boolean }) {
  const frameRef = useRef<HTMLElement>(null);

  return (
    <div className="absolute inset-0 flex min-h-0 flex-col gap-3.5 px-6 pt-4 pb-5 max-lg:static max-lg:px-4 2xl:gap-4 2xl:px-8 2xl:pt-6 2xl:pb-7">
      <motion.div {...rise(0)}>
        <MapHeader />
      </motion.div>

      <div className="grid min-h-0 flex-1 gap-4 max-lg:flex max-lg:flex-col lg:grid-cols-[minmax(0,1fr)_352px] 2xl:grid-cols-[minmax(0,1fr)_420px] 2xl:gap-5">
        <div className="flex min-h-0 min-w-0 flex-col gap-3.5 2xl:gap-4">
          <motion.section
            ref={frameRef}
            aria-label="Map and layers"
            className="archa-frame relative isolate min-h-[320px] flex-1 overflow-hidden rounded-3xl bg-sage shadow-[0_1px_0_rgb(11_13_12/0.04),0_18px_40px_-28px_rgb(11_13_12/0.45)] ring-1 ring-ink/10 max-lg:h-[62vh] max-lg:flex-none"
            {...rise(1)}
          >
            <MapView active={active} />
            <MapChrome frameRef={frameRef} />
            <LazyDraw />
          </motion.section>
          <motion.div {...rise(3)}>
            <ForestTimeline />
          </motion.div>
        </div>

        <motion.div className="flex min-h-0 flex-col" {...rise(2)}>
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
