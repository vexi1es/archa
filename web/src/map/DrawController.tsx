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
// The hint is a note in MapChrome's note stack ([data-map-notes], under the layer tabs); while it is there the
// other notes hide (ONLY_NOTE below), so it is the only one. Without the stack it keeps its old spot under the tabs.
import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { Pencil } from 'lucide-react';
import type * as GeoJSON from 'geojson';
import { TerraDraw, TerraDrawPolygonMode, ValidateNotSelfIntersecting } from 'terra-draw';
import { TerraDrawMapLibreGLAdapter } from 'terra-draw-maplibre-gl-adapter';
import { toast } from 'sonner';
import { DUR, EASE_EXIT, EASE_OUT } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useMapInstance, useMapNotesNode } from '@/map/mapRef';
import { useUi } from '@/store/ui';

const LIME = '#C8F36A';
const OBSIDIAN = '#0B0D0C';
/** While drawing, the hint is the only note in the stack (SPEC §4 C1): the other notes are hidden, not unmounted. */
const ONLY_NOTE = '[data-map-notes]:has(> [data-map-note="draw"]) > :not([data-map-note="draw"]) { display: none; }';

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

  const notes = useMapNotesNode();
  const hint = (
    <AnimatePresence>
      {drawing ? (
        <motion.div
          key="draw-hint"
          data-map-note="draw"
          initial={{ opacity: 0, y: -4 }}
          animate={{ opacity: 1, y: 0, transition: { duration: DUR.small, ease: EASE_OUT } }}
          exit={{ opacity: 0, transition: { duration: 0.11, ease: EASE_EXIT } }}
          role="status"
          aria-label="Drawing an area"
          className={cn(
            // as wide as the stack allows (360 px); the sentence wraps to a second line rather than run under the rail
            'pointer-events-auto flex min-h-7 w-fit max-w-full items-center gap-1.5 rounded-lg border border-ink/10 bg-paper/94 py-1 pr-0.5 pl-2.5 text-[12px] leading-4 font-medium tracking-[0.01em] text-ink-2 shadow-[0_1px_2px_rgb(11_13_12/0.06),0_4px_12px_rgb(11_13_12/0.08)]',
            !notes && 'absolute top-[60px] left-1/2 z-20 max-w-[min(420px,calc(100%-7rem))] -translate-x-1/2',
          )}
        >
          <Pencil className="size-3.5 shrink-0 text-forest" aria-hidden />
          <p className="min-w-0 text-ink">
            Click to add corners. Click the first corner or press <kbd className="num font-semibold text-forest">Enter</kbd> to
            finish.
          </p>
          <button
            type="button"
            onClick={() => finishDrawing(null)}
            className="ml-1 flex h-6 shrink-0 items-center gap-1 rounded-md px-2 font-semibold text-ink transition-colors duration-[120ms] ease-out hover:bg-ink/6"
          >
            Cancel <kbd className="num font-medium text-ink-3">Esc</kbd>
          </button>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
  return (
    <>
      <style>{ONLY_NOTE}</style>
      {notes ? createPortal(hint, notes) : hint}
    </>
  );
}
