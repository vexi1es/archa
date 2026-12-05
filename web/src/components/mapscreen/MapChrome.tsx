// Everything drawn on top of the map card (the reference's map chrome in the deck look):
//   top left     layer tabs: Satellite · Forest · Loss by year · ΔNDVI · Hansen loss (one overlay at a time,
//                built from meta.layers, never hard-coded);
//   top right    which summer the satellite picture shows (2018 | 2025; also picks the Forest layer's year),
//                then zoom, show the whole area, full screen and Draw area;
//   bottom left  the scale and the sensor caption (brief v1.1 §3.1: always visible);
//   bottom right legend (loss patches on/off, colour by year or cause, the overlay's legend), cursor coordinates.
import { useEffect, useMemo, useState, type ReactNode, type RefObject } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronDown, Columns2, Expand, Layers, LocateFixed, Minus, Mountain, PenLine, Plus, Satellite, Shrink, Target } from 'lucide-react';
import { toast } from 'sonner';
import { useMeta } from '@/api/client';
import type { LayerInfo, Meta } from '@/api/types';
import { Segmented } from '@/components/Segmented';
import { Switch } from '@/components/ui/switch';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { CAUSE_GROUPS, CAUSE_GROUP_ORDER, CONSTRUCTION, yearPalette } from '@/lib/colors';
import { formatLat, formatLon } from '@/lib/format';
import { DUR, EASE_OUT, flyMs } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { defaultBasemap, isBasemap, overlayOpacity, shortLayerLabel } from '@/map/layers';
import { useMapInstance } from '@/map/mapRef';
import { fitArea } from '@/map/view';
import { useUi, type ColorBy } from '@/store/ui';
import { useView } from '@/map/viewStore';
import { POINT_COLORS } from '@/map/ValidationPoints';
import { LayerLegend, YearRamp } from './Legend';

const YEAR = /\b((?:19|20)\d{2})\b/;
const NONE = '__satellite';
const HIRES = '__hires';

interface TabGroup {
  key: string;
  label: string;
  layers: LayerInfo[];
}

const yearOf = (l: LayerInfo) => YEAR.exec(l.id)?.[1] ?? YEAR.exec(l.title)?.[1] ?? null;

/** Overlays grouped by kind: forest_2018 + forest_2025 → "Forest" with a year; titles lose their year range. */
function groupOverlays(meta: Meta): TabGroup[] {
  const groups = new Map<string, TabGroup>();
  for (const l of meta.layers.filter((x) => !isBasemap(x))) {
    const key = l.id.replace(/_(?:19|20)\d{2}$/, '');
    const label = shortLayerLabel(l.id) ?? (l.title.replace(/\s*(?:19|20)\d{2}(?:\s*[–—\-→>]+\s*(?:19|20)\d{2})?\s*$/, '').trim() || l.title);
    const g = groups.get(key) ?? { key, label, layers: [] };
    g.layers.push(l);
    groups.set(key, g);
  }
  return [...groups.values()];
}

const GLASS = 'border bg-paper/92 shadow-[0_6px_18px_-10px_rgb(11_13_12/0.35)] backdrop-blur-md';

export function MapChrome({ frameRef }: { frameRef: RefObject<HTMLElement | null> }) {
  const meta = useMeta();
  const drawing = useUi((s) => s.drawing);
  // during the tour the caption sits at the bottom of the map: the legend and the small print step aside
  const touring = useView((s) => s.touring);
  const tourLayer = useUi((s) => Object.values(s.overlays).some(Boolean));
  if (!meta.data) return null;
  return (
    <div className="pointer-events-none absolute inset-0 z-10">
      <div className="absolute top-3 right-3 left-3 flex items-start justify-between gap-3">
        <LayerTabs meta={meta.data} />
        <PictureYear meta={meta.data} />
      </div>
      <div className="absolute top-[60px] right-3">
        <MapButtons meta={meta.data} frameRef={frameRef} />
      </div>
      {touring ? null : <Caption meta={meta.data} />}
      <AnimatePresence>
        {!drawing && (!touring || tourLayer) ? (
          <motion.div
            key="legend"
            // right 56 px (12 margin + 36 button + 8 gap) is the tool rail: zoom, whole area, full screen, Draw;
            // in a tour (layer steps only) it sits above the caption
            className={cn('absolute right-[56px]', touring ? 'bottom-[150px]' : 'bottom-[42px]')}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: DUR.panel, ease: EASE_OUT }}
          >
            <MapLegend meta={meta.data} />
          </motion.div>
        ) : null}
      </AnimatePresence>
      {touring ? null : <Coordinates />}
    </div>
  );
}

function useActiveOverlay(meta: Meta): LayerInfo | null {
  const overlays = useUi((s) => s.overlays);
  return useMemo(() => meta.layers.find((l) => !isBasemap(l) && overlays[l.id]) ?? null, [meta.layers, overlays]);
}

function LayerTabs({ meta }: { meta: Meta }) {
  const groups = useMemo(() => groupOverlays(meta), [meta]);
  const active = useActiveOverlay(meta);
  const basemapPref = useUi((s) => s.basemap);
  const setOverlayOnly = useUi((s) => s.setOverlayOnly);
  const basemap = meta.layers.find((l) => l.id === (basemapPref ?? defaultBasemap(meta))) ?? null;
  const picYear = basemap ? yearOf(basemap) : null;
  const activeKey = active ? (groups.find((g) => g.layers.includes(active))?.key ?? NONE) : NONE;

  const options = [
    { value: NONE, label: 'Satellite', title: 'Only the satellite picture and the loss sites' },
    ...groups.map((g) => ({ value: g.key, label: g.label, title: g.layers.map((l) => l.title).join(' · ') })),
  ];
  const pick = (key: string) => {
    if (key === NONE) return setOverlayOnly(null);
    const g = groups.find((x) => x.key === key);
    if (!g) return;
    const l = g.layers.find((x) => yearOf(x) === picYear) ?? g.layers[g.layers.length - 1];
    setOverlayOnly(l.id);
  };

  return (
    <div data-tour="layers" className="pointer-events-auto min-w-0 rounded-full">
      <div className="max-sm:hidden">
        <Segmented
          shape="pill"
          label="Map layer"
          layoutId="map-layer-tab"
          value={activeKey}
          onChange={pick}
          options={options}
          className={GLASS}
        />
      </div>
      {/* phones: one compact picker, every layer reachable */}
      <label className={cn(GLASS, 'relative flex h-11 items-center gap-2 rounded-full pr-3 pl-4 text-[13.5px] font-semibold text-ink sm:hidden')}>
        <Layers className="size-4 shrink-0 text-ink-3" aria-hidden />
        <span className="sr-only">Map layer</span>
        <select
          value={activeKey}
          onChange={(e) => pick(e.target.value)}
          className="min-w-0 appearance-none bg-transparent pr-5 outline-none"
        >
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <ChevronDown className="pointer-events-none absolute right-3 size-4 text-ink-3" aria-hidden />
      </label>
    </div>
  );
}

function PictureYear({ meta }: { meta: Meta }) {
  const basemaps = meta.layers.filter(isBasemap);
  const pref = useUi((s) => s.basemap);
  const setBasemap = useUi((s) => s.setBasemap);
  const setOverlayOnly = useUi((s) => s.setOverlayOnly);
  const active = useActiveOverlay(meta);
  const groups = useMemo(() => groupOverlays(meta), [meta]);
  const hires = useView((s) => s.hires);
  const setHires = useView((s) => s.setHires);
  if (!basemaps.length) return null;
  const value = hires ? HIRES : (pref ?? defaultBasemap(meta) ?? basemaps[0].id);

  const change = (id: string) => {
    // the optional high-res picture (only when the server is configured with one) sits over the Sentinel-2 one
    if (id === HIRES) return setHires(true);
    setHires(false);
    setBasemap(id);
    // the Forest tab follows the picture's year
    const l = meta.layers.find((x) => x.id === id);
    const y = l ? yearOf(l) : null;
    const g = active ? groups.find((x) => x.layers.includes(active)) : null;
    const twin = g && g.layers.length > 1 ? g.layers.find((x) => yearOf(x) === y) : null;
    if (twin && twin.id !== active?.id) setOverlayOnly(twin.id);
  };

  return (
    <div data-tour="base-year" className="pointer-events-auto shrink-0">
      <Segmented
        shape="pill"
        label="Satellite picture, summer of"
        layoutId="map-picture-year"
        value={value}
        onChange={change}
        className={GLASS}
        prefix={
          <span className="flex h-full items-center pr-1 pl-2 text-ink-3" title="Satellite picture, summer of" aria-hidden>
            <Satellite className="size-4" />
          </span>
        }
        options={[
          ...basemaps.map((l) => ({ value: l.id, label: yearOf(l) ?? l.title, ariaLabel: l.title, title: l.title })),
          ...(meta.hires ? [{ value: HIRES, label: 'High-res', title: `High-resolution picture: ${meta.hires.attribution}` }] : []),
        ]}
      />
    </div>
  );
}

function MapButtons({ meta, frameRef }: { meta: Meta; frameRef: RefObject<HTMLElement | null> }) {
  const map = useMapInstance();
  const area = useUi((s) => s.area);
  const drawing = useUi((s) => s.drawing);
  const startDrawing = useUi((s) => s.startDrawing);
  const finishDrawing = useUi((s) => s.finishDrawing);
  const [full, setFull] = useState(false);

  useEffect(() => {
    const on = () => setFull(!!document.fullscreenElement && document.fullscreenElement === frameRef.current);
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, [frameRef]);

  const toggleFull = () => {
    const el = frameRef.current;
    if (!el) return;
    // The browser may refuse (an embedded frame, a kiosk policy): say so instead of failing silently.
    const refused = () => toast("Full screen isn't available in this window", { id: 'fullscreen' });
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    else if (!el.requestFullscreen || document.fullscreenEnabled === false) refused();
    else void el.requestFullscreen().catch(refused);
  };

  return (
    <div className="pointer-events-auto flex flex-col items-end gap-2">
      <div className={cn('flex flex-col overflow-hidden rounded-2xl', GLASS)}>
        <MapButton label="Zoom in" onClick={() => map?.zoomIn({ duration: flyMs(250) })} disabled={!map} className="max-sm:hidden">
          <Plus />
        </MapButton>
        <MapButton label="Zoom out" onClick={() => map?.zoomOut({ duration: flyMs(250) })} disabled={!map} className="max-sm:hidden">
          <Minus />
        </MapButton>
        <span className="mx-2 h-px bg-ink/10 max-sm:hidden" aria-hidden />
        <MapButton label="Show the whole area" onClick={() => map && fitArea(map, meta, area)} disabled={!map}>
          <LocateFixed />
        </MapButton>
        {document.fullscreenEnabled ? (
          <MapButton label={full ? 'Leave full screen' : 'Full screen'} onClick={toggleFull} className="max-sm:hidden">
            {full ? <Shrink /> : <Expand />}
          </MapButton>
        ) : null}
      </div>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            data-tour="draw"
            onClick={() => (drawing ? finishDrawing(null) : startDrawing(false))}
            disabled={!map}
            aria-pressed={drawing}
            className={cn(
              // paper gap under the ring: the button floats over dark imagery, where a bare Deep Forest ring would vanish
              'grid size-9 max-sm:size-11 place-items-center rounded-2xl transition-colors duration-(--duration-hover) outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-paper disabled:opacity-50',
              drawing ? 'border border-forest/40 bg-signal text-ink' : cn(GLASS, 'text-ink-2 hover:text-ink'),
            )}
            aria-label={drawing ? 'Cancel drawing' : 'Draw an area'}
          >
            <PenLine className="size-[17px]" aria-hidden />
          </button>
        </TooltipTrigger>
        <TooltipContent side="left">{drawing ? 'Cancel drawing (Esc)' : 'Draw an area'}</TooltipContent>
      </Tooltip>
      <ViewToggles meta={meta} />
    </div>
  );
}

/** 3D relief, before/after swipe, validation points: each a pill that lights up lime when on. */
function ViewToggles({ meta }: { meta: Meta }) {
  const terrain = useView((s) => s.terrain3d);
  const set3d = useView((s) => s.set3d);
  const compare = useView((s) => s.compare);
  const setCompare = useView((s) => s.setCompare);
  const points = useView((s) => s.points);
  const setPoints = useView((s) => s.setPoints);
  const items = [
    meta.terrain
      ? { key: '3d', on: terrain, label: terrain ? 'Back to flat map' : '3D relief', icon: <Mountain />, text: '3D', toggle: () => set3d(!terrain) }
      : null,
    {
      key: 'cmp',
      on: compare !== null,
      label: compare !== null ? 'Close the 2018 / 2025 comparison' : 'Compare 2018 and 2025 (swipe)',
      icon: <Columns2 />,
      text: null,
      toggle: () => setCompare(compare !== null ? null : 0.5),
    },
    { key: 'pts', on: points, label: points ? 'Hide validation points' : 'Show validation points', icon: <Target />, text: null, toggle: () => setPoints(!points) },
  ].filter((x): x is NonNullable<typeof x> => !!x);
  return (
    <div className={cn('flex flex-col overflow-hidden rounded-2xl', GLASS)}>
      {items.map((it) => (
        <Tooltip key={it.key}>
          <TooltipTrigger asChild>
            <button
              type="button"
              onClick={it.toggle}
              data-tour={it.key === '3d' ? '3d-toggle' : it.key === 'cmp' ? 'compare-toggle' : 'points-toggle'}
              aria-pressed={it.on}
              aria-label={it.label}
              className={cn(
                'grid size-9 max-sm:size-11 place-items-center transition-colors duration-(--duration-hover) outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset [&_svg]:size-[17px]',
                it.on ? 'bg-signal text-ink' : 'text-ink-2 hover:bg-sage hover:text-ink',
              )}
            >
              {it.text ? <span className="text-[12px] font-extrabold tracking-tight">{it.text}</span> : it.icon}
            </button>
          </TooltipTrigger>
          <TooltipContent side="left">{it.label}</TooltipContent>
        </Tooltip>
      ))}
    </div>
  );
}

function MapButton({
  label,
  onClick,
  disabled,
  className,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  /** e.g. hidden on phones, where pinch zoom and the browser do the job */
  className?: string;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={onClick}
          disabled={disabled}
          aria-label={label}
          className={cn(
            'grid size-9 place-items-center text-ink-2 transition-colors duration-(--duration-hover) outline-none hover:bg-sage hover:text-ink focus-visible:bg-sage focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:opacity-50 max-sm:size-11 [&_svg]:size-[17px]',
            className,
          )}
        >
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent side="left">{label}</TooltipContent>
    </Tooltip>
  );
}

function MapLegend({ meta }: { meta: Meta }) {
  const show = useUi((s) => s.showPatches);
  const setShow = useUi((s) => s.setShowPatches);
  const colorBy = useUi((s) => s.colorBy);
  const setColorBy = useUi((s) => s.setColorBy);
  const overlay = useActiveOverlay(meta);
  const years = meta.years.loss;
  const colors = yearPalette(years, meta);

  return (
    <section data-tour="legend" aria-label="Legend" className={cn('pointer-events-auto w-[272px] rounded-2xl p-3 max-sm:w-auto max-sm:max-w-[calc(100vw-96px)] max-sm:p-1.5', GLASS)}>
      <div className="flex min-w-0 items-center gap-2">
        <Switch id="legend-patches" checked={show} onCheckedChange={setShow} className="data-checked:bg-forest" />
        <label htmlFor="legend-patches" className="line min-w-0 flex-1 cursor-pointer text-[13.5px] font-semibold text-ink">
          Loss sites
        </label>
        <Segmented<ColorBy>
          shape="pill"
          label="Colour loss sites by"
          layoutId="legend-colorby"
          value={colorBy}
          onChange={setColorBy}
          // the pill shape of the map tabs, at the legend's smaller size
          className="h-7 p-0.5 [&_button]:px-2.5 [&_button]:text-[12px]"
          options={[
            { value: 'year', label: 'Year' },
            { value: 'cause', label: 'Cause' },
          ]}
        />
      </div>
      <AnimatePresence initial={false}>
        {show ? (
          <motion.div
            key="patches"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: DUR.panel, ease: EASE_OUT }}
            // phones: the legend is one 36 px row (the year bars under the map carry the same colours)
            className="overflow-hidden max-sm:hidden"
          >
            <div className="pt-2.5">
              {colorBy === 'year' ? (
                <YearRamp items={years.map((y) => ({ color: colors[y], label: String(y) }))} />
              ) : (
                <ul className="flex flex-wrap gap-x-3 gap-y-1">
                  {CAUSE_GROUP_ORDER.map((c) => (
                    <li key={c} className="flex items-center gap-1.5 text-[12px] whitespace-nowrap text-ink-2">
                      {c === 'construction' ? (
                        <CONSTRUCTION.icon className="size-3 shrink-0" style={{ color: CAUSE_GROUPS[c].color }} aria-hidden />
                      ) : (
                        <span className="size-2.5 rounded-full ring-1 ring-ink/15" style={{ backgroundColor: CAUSE_GROUPS[c].color }} aria-hidden />
                      )}
                      <span title={CAUSE_GROUPS[c].label}>{CAUSE_GROUPS[c].short}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
      <PointsLegend />
      <AnimatePresence initial={false} mode="popLayout">
        {overlay ? (
          <motion.div
            key={overlay.id}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: DUR.panel, ease: EASE_OUT }}
            className="mt-3 border-t pt-2.5"
          >
            {/* the server's title without the overview-zoom note (in the tooltip); wraps rather than being cut */}
            <p className="mb-1.5 text-[12px] leading-4 font-semibold text-balance text-ink" title={overlay.title}>
              {overlay.title.split('. Overview zooms')[0]}
            </p>
            <LayerLegend layer={overlay} />
            <OverlayOpacity id={overlay.id} />
          </motion.div>
        ) : null}
      </AnimatePresence>
    </section>
  );
}

/** Opacity of the shown overlay over the satellite picture (the tiles keep their baked colours). */
function OverlayOpacity({ id }: { id: string }) {
  const value = useUi((s) => s.opacity[id]) ?? overlayOpacity(id);
  const setOpacity = useUi((s) => s.setOpacity);
  return (
    <label className="mt-2 flex h-6 min-w-0 items-center gap-2.5 text-[12px] text-ink-3 max-sm:h-11">
      <span className="shrink-0">Opacity</span>
      <input
        type="range"
        min={0}
        max={100}
        step={5}
        value={Math.round(value * 100)}
        onChange={(e) => setOpacity(id, Number(e.target.value) / 100)}
        className="h-1 min-w-0 flex-1 cursor-pointer accent-forest max-sm:h-11"
        aria-label="Overlay opacity"
      />
      <span className="num w-9 shrink-0 text-right text-ink-2">{Math.round(value * 100)}%</span>
    </label>
  );
}

function Caption({ meta }: { meta: Meta }) {
  // Brief v1.1 §3.1: the server's caption as is (sensor, dates, CRS), always on the map.
  const caption = meta.sensor?.caption?.trim();
  if (!caption) return null;
  return (
    <div className={cn('absolute bottom-3 left-3 max-w-[calc(100%-300px)] rounded-full px-3 py-1', GLASS, 'max-md:max-w-[calc(100%-4.5rem)] max-md:rounded-xl')}>
      {/* phones: the caption wraps instead of being cut */}
      <p className="line text-[11px] font-medium text-ink-2 max-md:whitespace-normal" title={caption}>
        {caption}
      </p>
    </div>
  );
}

function Coordinates() {
  const map = useMapInstance();
  const [pos, setPos] = useState<{ lng: number; lat: number; cursor: boolean } | null>(null);

  useEffect(() => {
    if (!map) return;
    let raf = 0;
    let overMap = false;
    const centre = () => {
      const c = map.getCenter();
      setPos({ lng: c.lng, lat: c.lat, cursor: false });
    };
    const onMove = (e: { lngLat: { lng: number; lat: number } }) => {
      overMap = true;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => setPos({ lng: e.lngLat.lng, lat: e.lngLat.lat, cursor: true }));
    };
    const onOut = () => {
      overMap = false;
      cancelAnimationFrame(raf);
      centre();
    };
    const onMoveEnd = () => {
      if (!overMap) centre();
    };
    centre();
    map.on('mousemove', onMove);
    map.on('mouseout', onOut);
    map.on('moveend', onMoveEnd);
    return () => {
      cancelAnimationFrame(raf);
      map.off('mousemove', onMove);
      map.off('mouseout', onOut);
      map.off('moveend', onMoveEnd);
    };
  }, [map]);

  if (!pos) return null;
  return (
    <div className={cn('absolute right-[42px] bottom-3 rounded-full px-2.5 py-1 max-md:hidden', GLASS)} aria-hidden>
      <p className="num text-[11px] whitespace-nowrap text-ink-2">
        {pos.cursor ? '' : 'Centre '}
        {formatLat(pos.lat)}, {formatLon(pos.lng)}
      </p>
    </div>
  );
}

function PointsLegend() {
  const on = useView((s) => s.points);
  if (!on) return null;
  const dot = (c: string, kind: 'person' | 'ai' | 'none') => (
    <span
      className="size-2.5 shrink-0 rounded-full"
      style={
        kind === 'person'
          ? { backgroundColor: c, boxShadow: '0 0 0 1.5px #f2f3ee, 0 0 0 2.5px rgb(11 13 12 / 0.25)' }
          : kind === 'ai'
            ? { backgroundColor: '#0b0d0c', boxShadow: `inset 0 0 0 2px ${c}` }
            : { boxShadow: 'inset 0 0 0 1.5px #5c6761' }
      }
      aria-hidden
    />
  );
  return (
    <div className="mt-3 border-t pt-2.5">
      <p className="line mb-1.5 text-[12px] font-semibold text-ink">Validation points: loss on the ground?</p>
      <ul className="flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-ink-2">
        <li className="flex items-center gap-1.5">{dot(POINT_COLORS.yes, 'person')}yes</li>
        <li className="flex items-center gap-1.5">{dot(POINT_COLORS.no, 'person')}no</li>
        <li className="flex items-center gap-1.5">{dot(POINT_COLORS.unclear, 'person')}unclear</li>
        <li className="flex items-center gap-1.5">{dot(POINT_COLORS.yes, 'ai')}AI-read</li>
        <li className="flex items-center gap-1.5">{dot('', 'none')}not labelled</li>
      </ul>
    </div>
  );
}
