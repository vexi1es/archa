// Drawing an area on the map (brief §3.3) with terra-draw's polygon mode.
//
// How it works:
//   1. Something calls useUi().startDrawing() (the "Draw area" button in Filters or in the export dialog).
//   2. While `drawing` is true, the effect below starts terra-draw on the shared MapLibre map.
//   3. When the user closes the polygon, terra-draw fires `finish`; we read the polygon from its store and call
//      useUi().finishDrawing(polygon). That makes it the area for the summary, the Loss sites list, the map mask
//      and the export: they all use one selection rule (src/lib/select.ts).
//   4. `drawing` turns false, the effect cleans up: terra-draw stops and removes its own layers.
//      From then on MapView draws the area (outline + dimmed outside), not terra-draw.
// Esc or "Cancel" calls finishDrawing(null): the previous area stays.
import { useEffect } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type * as GeoJSON from 'geojson';
import { TerraDraw, TerraDrawPolygonMode, ValidateNotSelfIntersecting } from 'terra-draw';
import { TerraDrawMapLibreGLAdapter } from 'terra-draw-maplibre-gl-adapter';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { DUR, EASE_OUT } from '@/lib/motion';
import { useMapInstance } from '@/map/mapRef';
import { useUi } from '@/store/ui';

const LIME = '#C8F36A';
const OBSIDIAN = '#0B0D0C';

export function DrawController() {
  const map = useMapInstance();
  const drawing = useUi((s) => s.drawing);
  const finishDrawing = useUi((s) => s.finishDrawing);

  useEffect(() => {
    if (!map || !drawing) return;

    const draw = new TerraDraw({
      adapter: new TerraDrawMapLibreGLAdapter({ map }),
      modes: [
        new TerraDrawPolygonMode({
          // Enter closes the polygon; Esc is ours (below): it leaves drawing altogether.
          keyEvents: { cancel: null, finish: 'Enter' },
          // A self-crossing outline is refused when a corner is placed or the shape is closed:
          // the server's intersection test needs a valid polygon. Say so, instead of ignoring the click.
          validation: (feature, { updateType }) => {
            const t: string = updateType;
            if (t !== 'commit' && t !== 'finish') return { valid: true };
            const result = ValidateNotSelfIntersecting(feature);
            if (!result.valid) toast("The outline can't cross itself", { id: 'draw-cross' });
            return result;
          },
          styles: {
            fillColor: LIME,
            fillOpacity: 0.14,
            outlineColor: LIME,
            outlineWidth: 2,
            closingPointColor: LIME,
            closingPointWidth: 6,
            closingPointOutlineColor: OBSIDIAN,
            closingPointOutlineWidth: 2,
          },
        }),
      ],
    });
    draw.start();
    draw.setMode('polygon');

    draw.on('finish', (id, context) => {
      if (context.action !== 'draw') return;
      const f = draw.getSnapshotFeature(id);
      if (f?.geometry.type !== 'Polygon') return;
      finishDrawing({ type: 'Polygon', coordinates: f.geometry.coordinates as GeoJSON.Position[][] });
    });

    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      finishDrawing(null);
    };
    window.addEventListener('keydown', onKey);
    const canvas = map.getCanvas();
    canvas.style.cursor = 'crosshair';
    map.doubleClickZoom.disable(); // a double-click closes the polygon instead of zooming

    return () => {
      window.removeEventListener('keydown', onKey);
      draw.stop();
      canvas.style.cursor = '';
      map.doubleClickZoom.enable();
    };
  }, [map, drawing, finishDrawing]);

  return (
    <AnimatePresence>
      {drawing ? (
        <motion.div
          key="draw-hint"
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8 }}
          transition={{ duration: DUR.panel, ease: EASE_OUT }}
          role="status"
          aria-label="Drawing an area"
          className="absolute top-[60px] left-1/2 z-20 flex w-max max-w-[calc(100%-7rem)] -translate-x-1/2 items-center gap-3 rounded-full border border-forest/30 bg-paper/95 py-1.5 pr-1.5 pl-4 shadow-[0_12px_32px_-14px_rgb(11_13_12/0.5)] backdrop-blur"
        >
          <span className="size-2.5 shrink-0 animate-pulse rounded-full bg-signal ring-2 ring-ink/80 motion-reduce:animate-none" aria-hidden />
          <p className="line min-w-0 text-[13px] leading-5 text-ink">
            Click to add corners, close on the first one or press <kbd className="num font-semibold text-forest">Enter</kbd>
          </p>
          <Button variant="outline" size="sm" onClick={() => finishDrawing(null)} className="shrink-0 rounded-full bg-paper">
            Cancel <kbd className="num ml-1 text-[11px] text-ink-3">Esc</kbd>
          </Button>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
