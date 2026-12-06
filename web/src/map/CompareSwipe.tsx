// Before/after swipe on the main map: a second, non-interactive MapLibre map with the 2018 picture sits on top,
// clipped to the left of a handle, and follows the main camera (also in 3D). The main map shows 2025 on the right.
// Drag the handle (or use ← → on it); the tour can glide it.
import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronsLeftRight, X } from 'lucide-react';
import { Map as MlMap, type FilterSpecification, type GeoJSONSource, type StyleSpecification } from 'maplibre-gl';
import { useMeta } from '@/api/client';
import { BRAND } from '@/lib/colors';
import { DUR, EASE_OUT } from '@/lib/motion';
import { useSelection } from '@/lib/useSelection';
import { rasterSource } from '@/map/layers';
import { useMapInstance } from '@/map/mapRef';
import { addTerrainSources, TERRAIN_EXAGGERATION } from '@/map/terrain';
import { useView } from '@/map/viewStore';
import { useUi } from '@/store/ui';

const yearOf = (id: string) => /(\d{4})$/.exec(id)?.[1] ?? id;

export function CompareSwipe() {
  const map = useMapInstance();
  const meta = useMeta().data;
  const compare = useView((s) => s.compare);
  const setCompare = useView((s) => s.setCompare);
  const terrain = useView((s) => s.terrain3d);
  const selectedId = useUi((s) => s.selectedId);
  const showSites = useUi((s) => s.showPatches);
  const sel = useSelection();
  const holder = useRef<HTMLDivElement>(null);
  const [m2, setM2] = useState<MlMap | null>(null);
  const on = compare !== null;

  const basemaps = meta?.layers.filter((l) => l.id.startsWith('truecolor')) ?? [];
  const before = basemaps[0] ?? null;
  const after = basemaps[basemaps.length - 1] ?? null;

  // the main map shows the later picture while comparing
  useEffect(() => {
    if (on && after) useUi.getState().setBasemap(after.id);
  }, [on, after]);

  useEffect(() => {
    if (!on || !map || !meta || !before || !holder.current) return;
    const style: StyleSpecification = {
      version: 8,
      sources: { pic: rasterSource(before) },
      layers: [
        // where the 2018 composite has no clear view: a neutral ground, not a glaring pale block
        { id: 'bg', type: 'background', paint: { 'background-color': '#7a6a55' } },
        { id: 'pic', type: 'raster', source: 'pic', paint: { 'raster-resampling': 'linear', 'raster-fade-duration': 150 } },
      ],
    };
    const m = new MlMap({
      container: holder.current,
      style,
      interactive: false,
      attributionControl: false,
      center: map.getCenter(),
      zoom: map.getZoom(),
      pitch: map.getPitch(),
      bearing: map.getBearing(),
      maxPitch: 72,
      renderWorldCopies: false,
      fadeDuration: 0,
    });
    m.on('load', () => {
      m.addSource('sites', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      m.addLayer({ id: 'sites-halo', type: 'line', source: 'sites', paint: { 'line-color': BRAND.ivory, 'line-width': 4, 'line-opacity': 0.75 } });
      m.addLayer({
        id: 'sites-line',
        type: 'line',
        source: 'sites',
        paint: { 'line-color': BRAND.ink, 'line-width': 1.6, 'line-dasharray': [2.5, 1.6] },
      });
      // the selected site as on the main map while comparing: outline only (the ground inside must show),
      // a 2 px dashed ink line on an ivory casing
      const none = ['==', ['get', 'id'], ''] as FilterSpecification;
      m.addLayer({
        id: 'sites-selected-casing',
        type: 'line',
        source: 'sites',
        filter: none,
        paint: { 'line-color': BRAND.ivory, 'line-width': 4, 'line-opacity': 0.85 },
      });
      m.addLayer({
        id: 'sites-selected',
        type: 'line',
        source: 'sites',
        filter: none,
        paint: { 'line-color': BRAND.ink, 'line-width': 2, 'line-dasharray': [2, 1.5] },
      });
      addTerrainSources(m, meta);
      setM2(m);
    });
    const sync = () => m.jumpTo({ center: map.getCenter(), zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() });
    map.on('move', sync);
    const ro = new ResizeObserver(() => m.resize());
    ro.observe(holder.current);
    return () => {
      map.off('move', sync);
      ro.disconnect();
      setM2(null);
      m.remove();
    };
  }, [on, map, meta, before]);

  useEffect(() => {
    if (!m2) return;
    // the 2018 half shows the sites only when the main map does (`sites=0` hides both)
    (m2.getSource('sites') as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: showSites ? sel.features : [] });
  }, [m2, sel.features, showSites]);
  useEffect(() => {
    if (!m2) return;
    for (const id of ['sites-selected-casing', 'sites-selected']) m2.setFilter(id, ['==', ['get', 'id'], selectedId ?? '']);
  }, [m2, selectedId]);
  useEffect(() => {
    if (!m2 || !m2.getSource('dem')) return;
    m2.setTerrain(terrain ? { source: 'dem', exaggeration: TERRAIN_EXAGGERATION } : null);
  }, [m2, terrain]);

  const drag = (e: RPointerEvent<HTMLDivElement>) => {
    const box = holder.current?.parentElement?.parentElement?.getBoundingClientRect();
    if (!box) return;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const move = (x: number) => setCompare((x - box.left) / box.width);
    move(e.clientX);
    const onMove = (ev: PointerEvent) => move(ev.clientX);
    const up = () => {
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
    };
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };

  const pct = (compare ?? 0.5) * 100;
  return (
    <AnimatePresence>
      {on && before && after ? (
        <motion.div
          key="compare"
          className="pointer-events-none absolute inset-0 z-[5]"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: DUR.panel, ease: EASE_OUT }}
        >
          {/* the map container must not carry the positioning: maplibre-gl.css makes it position: relative */}
          <div className="absolute inset-0" style={{ clipPath: `inset(0 ${100 - pct}% 0 0)` }}>
            <div ref={holder} className="h-full w-full" />
          </div>
          <div className="absolute inset-y-0 w-0" style={{ left: `${pct}%` }}>
            <div className="absolute inset-y-0 -left-px w-0.5 bg-ivory shadow-[0_0_0_1px_rgb(11_13_12/0.35)]" />
            <div
              role="slider"
              data-tour="swipe-handle"
              tabIndex={0}
              aria-label={`Swipe between ${yearOf(before.id)} and ${yearOf(after.id)}`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(pct)}
              onPointerDown={drag}
              onKeyDown={(e) => {
                if (e.key === 'ArrowLeft') setCompare((compare ?? 0.5) - 0.05);
                if (e.key === 'ArrowRight') setCompare((compare ?? 0.5) + 0.05);
              }}
              className="pointer-events-auto absolute top-1/2 -left-5 grid size-10 -translate-y-1/2 cursor-ew-resize touch-none place-items-center rounded-full bg-signal text-ink shadow-[0_8px_24px_-8px_rgb(11_13_12/0.6)] ring-2 ring-ink/80 outline-none focus-visible:ring-4"
            >
              <ChevronsLeftRight className="size-5" strokeWidth={2.4} aria-hidden />
            </div>
            {/* the years sit either side of the handle: up at the top they slid under the map's chips (Last scan) */}
            <span className="num absolute top-1/2 right-8 -translate-y-1/2 rounded-full bg-ink px-2.5 py-1 text-[13px] font-bold text-ivory">
              {yearOf(before.id)}
            </span>
            <span className="num absolute top-1/2 left-8 -translate-y-1/2 rounded-full bg-signal px-2.5 py-1 text-[13px] font-bold text-ink ring-1 ring-ink/20">
              {yearOf(after.id)}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setCompare(null)}
            className="pointer-events-auto absolute bottom-[52px] left-1/2 flex h-8 max-sm:top-[100px] max-sm:bottom-auto max-sm:h-11 -translate-x-1/2 items-center gap-1.5 rounded-full border border-ink/10 bg-paper/94 px-3 text-[13px] font-semibold text-ink shadow-[0_1px_2px_rgb(11_13_12/0.06),0_4px_12px_rgb(11_13_12/0.08)] transition-colors duration-[120ms] ease-out hover:bg-sage"
          >
            <X className="size-3.5" aria-hidden />
            Close comparison
          </button>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
