// Everything drawn on top of the map card (the reference's map chrome in the deck look), in fixed slots so that
// nothing overlaps at 1280×720 (SPEC §4 C2):
//   top left     layer tabs: Satellite · Loss map · Green cover · Hansen loss, and "More" (NDVI change · Greenness
//                drop · One summer) in a popover; one overlay at a time, labels from map/layers.ts; phones: a select;
//   top right    which summer the satellite picture shows (2018 | 2025; also picks the Forest layer's year);
//   under tabs   the note stack (#map-notes): last scan, picture note, and (portalled by the map engine) the
//                empty-map message and the drawing hint, one under the other;
//   right edge   zoom, whole area, full screen; Draw area; 3D, swipe, validation points;
//   bottom left  the scale and the sensor caption (brief v1.1 §3.1: always visible);
//   bottom right legend (sites on/off, colour by year or cause, the overlay's legend; a chip while a site is selected or
//                an area is drawn), cursor coordinates.
// Every overlay uses the elev-1 recipe (SPEC §2.5): paper at 94 %, a hairline and a soft shadow, no blur (a blur
// over the repainting WebGL canvas costs a GPU pass every frame).
import { useEffect, useMemo, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Columns2,
  Expand,
  Layers,
  LocateFixed,
  Minus,
  Mountain,
  PenLine,
  Plus,
  Satellite,
  Shrink,
  Target,
} from 'lucide-react';
import { toast } from 'sonner';
import { useMeta } from '@/api/client';
import type { LayerInfo, Meta } from '@/api/types';
import { Segmented } from '@/components/Segmented';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Switch } from '@/components/ui/switch';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { CAUSE_GROUPS, CAUSE_GROUP_ORDER, CONSTRUCTION, yearPalette } from '@/lib/colors';
import { DUR, EASE_EXIT, EASE_OUT, PILL, flyMs } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { defaultBasemap, isBasemap, layerTitle, layerTooltip, overlayOpacity, shortLayerLabel } from '@/map/layers';
import { useMapInstance } from '@/map/mapRef';
import { MAP_NOTES_ID } from '@/map/MissingTiles';
import { fitArea } from '@/map/view';
import { useUi, type ColorBy } from '@/store/ui';
import { useView } from '@/map/viewStore';
import { POINT_COLORS } from '@/map/ValidationPoints';
import { LayerLegend, YearRamp } from './Legend';

const YEAR = /\b((?:19|20)\d{2})\b/;
const NONE = '__satellite';
const HIRES = '__hires';

/** SPEC §2.5 elev-1 (index.css): everything over the map (tabs, year, rail, legend, notes, caption, coordinates). */
const ELEV1 = 'elev-1';
/** SPEC §2.2: map chrome text */
const CAPTION = 'text-caption';
/** one item of the layer tabs: the map look of the segmented control, 8 px side padding so that the five items fit at
 *  1280 even with the longest "More" layer shown ("Greenness drop": 465 of 471 px, measured) */
const TAB =
  'relative h-full rounded-full px-2 text-small font-semibold whitespace-nowrap transition-colors duration-(--duration-hover) outline-none focus-visible:ring-2 focus-visible:ring-forest focus-visible:ring-offset-1 focus-visible:ring-offset-surface';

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

/** The inspector's tabs, in this order: Loss map · Forest mask · Hansen loss (after Satellite). Any other overlay
 *  (NDVI change, NDVI baseline, v2 candidates, or one the server adds later) goes into "More", so the row always
 *  fits at 1280. Names unchanged (verdict #33). */
const tabRank = (id: string) => (id === 'loss_v3' ? 0 : id.startsWith('forest_') ? 1 : id.startsWith('hansen') ? 2 : -1);
const moreRank = (id: string) => (id.startsWith('dndvi') ? 0 : id === 'loss_improved' ? 2 : id.startsWith('loss_') ? 1 : 3);
/** a tab's tooltip: the plain sentence from layers.ts, else the layer titles */
const tipOf = (g: TabGroup) => layerTooltip(g.layers[0].id) ?? g.layers.map(layerTitle).join(' · ');

export function MapChrome({ frameRef }: { frameRef: RefObject<HTMLElement | null> }) {
  const meta = useMeta();
  // during the tour the caption sits at the bottom of the map: the legend and the small print step aside
  const touring = useView((s) => s.touring);
  // on a short map the caption sits under the map instead: the legend keeps its place
  const docked = useView((s) => s.tourDocked);
  // in a tour the legend shows only on the layer steps
  const tourLayer = useUi((s) => Object.values(s.overlays).some(Boolean));
  return (
    <div className="pointer-events-none absolute inset-0 z-10">
      {/* The note stack, under the layer tabs at the left: notes portal into it (AlertsChip, MissingTiles, and the
          map engine's empty message and drawing hint), each 28 px tall, one under the other. Rendered before the
          metadata arrives so the portals always find it; keep the id and data attribute stable. */}
      <div
        id={MAP_NOTES_ID}
        data-map-notes
        className="absolute top-[60px] left-3 flex max-w-[min(360px,calc(100%-68px))] flex-col items-start gap-2"
      />
      {meta.data ? (
        <>
          <div className="absolute top-3 right-3 left-3 flex items-start justify-between gap-2">
            <LayerTabs meta={meta.data} />
            <PictureYear meta={meta.data} />
          </div>
          {/* bottom 46 px keeps the rail off the attribution (i) in the corner: on a map too short for one column
              the lower groups wrap into a second column to the left instead */}
          <div data-map-rail className="absolute top-[60px] right-3 bottom-[46px]">
            <MapButtons meta={meta.data} frameRef={frameRef} />
          </div>
          {touring ? null : <Caption meta={meta.data} />}
          <AnimatePresence>
            {!touring || tourLayer ? (
              <motion.div
                key="legend"
                // right 56 px (12 margin + 36 button + 8 gap) is the tool rail: zoom, whole area, full screen, Draw;
                // bottom 42 px leaves the bottom row to the caption and the coordinates; in a tour it sits above
                // the tour caption (unless that caption sits under a short map)
                className={cn('absolute right-[56px] flex justify-end', touring && !docked ? 'bottom-[150px]' : 'bottom-[42px]')}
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
        </>
      ) : null}
    </div>
  );
}

function useActiveOverlay(meta: Meta): LayerInfo | null {
  const overlays = useUi((s) => s.overlays);
  return useMemo(() => meta.layers.find((l) => !isBasemap(l) && overlays[l.id]) ?? null, [meta.layers, overlays]);
}

/** Tabs + "More". The active one carries the black thumb, which glides between them (one layoutId); when a layer
 *  from "More" is shown, "More" takes its name. `layer=` in the URL works for every layer, inline or not. */
function LayerTabs({ meta }: { meta: Meta }) {
  const groups = useMemo(() => groupOverlays(meta), [meta]);
  const tabs = useMemo(
    () => groups.filter((g) => tabRank(g.layers[0].id) >= 0).sort((a, b) => tabRank(a.layers[0].id) - tabRank(b.layers[0].id)),
    [groups],
  );
  const more = useMemo(
    () => groups.filter((g) => tabRank(g.layers[0].id) < 0).sort((a, b) => moreRank(a.layers[0].id) - moreRank(b.layers[0].id)),
    [groups],
  );
  const active = useActiveOverlay(meta);
  const basemapPref = useUi((s) => s.basemap);
  const setOverlayOnly = useUi((s) => s.setOverlayOnly);
  const [open, setOpen] = useState(false);
  const basemap = meta.layers.find((l) => l.id === (basemapPref ?? defaultBasemap(meta))) ?? null;
  const picYear = basemap ? yearOf(basemap) : null;
  const activeKey = active ? (groups.find((g) => g.layers.includes(active))?.key ?? NONE) : NONE;
  const moreActive = more.find((g) => g.key === activeKey) ?? null;

  const options = [
    { value: NONE, label: 'Satellite', title: 'Only the satellite picture and the sites' },
    ...tabs.map((g) => ({ value: g.key, label: g.label, title: tipOf(g) })),
  ];
  const checked = options.findIndex((o) => o.value === activeKey);

  const pick = (key: string) => {
    if (key === NONE) return setOverlayOnly(null);
    const g = groups.find((x) => x.key === key);
    if (!g) return;
    const l = g.layers.find((x) => yearOf(x) === picYear) ?? g.layers[g.layers.length - 1];
    setOverlayOnly(l.id);
  };

  // radio-group keys, as in Segmented: arrows move and choose; with a "More" layer shown, they start from the ends
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const from = checked >= 0 ? checked : step > 0 ? -1 : options.length;
    const next = options[(from + step + options.length) % options.length];
    pick(next.value);
    e.currentTarget.querySelector<HTMLButtonElement>(`[data-value="${CSS.escape(next.value)}"]`)?.focus();
  };

  const thumb = <motion.span layoutId="map-layer-tab" className="absolute inset-0 rounded-full bg-ink" transition={PILL} />;

  return (
    <div data-tour="layers" className="pointer-events-auto min-w-0 rounded-full">
    <div data-map-tabs className={cn('flex h-9 min-w-0 items-center gap-0.5 rounded-full p-[3px] max-sm:hidden', ELEV1)}>
      <div role="radiogroup" aria-label="Map layer" onKeyDown={onKeyDown} className="flex h-full items-center gap-0.5">
        {options.map((o, i) => {
          const on = o.value === activeKey;
          return (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={on}
              title={o.title}
              data-value={o.value}
              // roving focus; with a "More" layer shown, the first tab takes it
              tabIndex={on || (checked < 0 && i === 0) ? 0 : -1}
              onClick={() => pick(o.value)}
              className={cn(TAB, on ? 'text-bg' : 'text-ink-2 hover:text-ink')}
            >
              {on ? thumb : null}
              <span className="relative">{o.label}</span>
            </button>
          );
        })}
      </div>
      {more.length ? (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              data-map-more
              aria-label={moreActive ? `More layers: ${moreActive.label} shown` : 'More layers'}
              title={moreActive ? tipOf(moreActive) : more.map((g) => g.label).join(' · ')}
              className={cn(TAB, 'flex items-center gap-1', moreActive ? 'text-bg' : 'text-ink-2 hover:text-ink aria-expanded:text-ink')}
            >
              {moreActive ? thumb : null}
              {/* the shown layer's name without its bracket ("Greenness drop"), so the row still fits at 1280 */}
              <span className="relative">{moreActive ? moreActive.label.replace(/\s*\(.*\)\s*$/, '') : 'More'}</span>
              <ChevronDown
                className={cn('relative size-3 shrink-0 transition-transform duration-(--duration-hover)', open && 'rotate-180')}
                strokeWidth={2.5}
                aria-hidden
              />
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="end"
            sideOffset={8}
            // elev-2 (SPEC §2.5), spelled out so it replaces the popover's own background, ring and shadow
            className="w-[280px] gap-0 rounded-xl border border-line bg-surface p-1.5 shadow-[0_8px_24px_rgb(11_13_12/0.12)] ring-0"
          >
            <div role="radiogroup" aria-label="More map layers" className="flex flex-col gap-0.5">
              {more.map((g) => {
                const on = g.key === activeKey;
                return (
                  <button
                    key={g.key}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => {
                      pick(g.key);
                      setOpen(false);
                    }}
                    className={cn(
                      'flex w-full min-w-0 items-start gap-2.5 rounded-md px-2.5 py-2 text-left transition-colors duration-(--duration-hover) outline-none hover:bg-sage focus-visible:bg-sage focus-visible:ring-2 focus-visible:ring-ring',
                      on && 'bg-sage',
                    )}
                  >
                    <span className="min-w-0 flex-1">
                      <span className={cn('block text-body text-ink', on ? 'font-bold' : 'font-semibold')}>{g.label}</span>
                      <span className="block text-caption text-ink-3">{tipOf(g)}</span>
                    </span>
                    {on ? <Check className="mt-0.5 size-4 shrink-0 text-forest" strokeWidth={2.5} aria-hidden /> : null}
                  </button>
                );
              })}
            </div>
          </PopoverContent>
        </Popover>
      ) : null}
    </div>
      {/* phones: one compact picker, every layer reachable (team round 5) */}
      <label className={cn(ELEV1, 'relative flex h-11 items-center gap-2 rounded-full pr-3 pl-4 text-body font-semibold text-ink sm:hidden')}>
        <Layers className="size-4 shrink-0 text-ink-3" aria-hidden />
        <span className="sr-only">Map layer</span>
        <select
          value={activeKey}
          onChange={(e) => pick(e.target.value)}
          className="min-w-0 appearance-none bg-transparent pr-5 outline-none"
        >
          {[...options, ...more.map((g) => ({ value: g.key, label: g.label }))].map((o) => (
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
        surface="map"
        label="Satellite picture, summer of"
        layoutId="map-picture-year"
        value={value}
        onChange={change}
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
    <div className="pointer-events-auto flex max-h-full flex-col flex-wrap-reverse items-end gap-2">
      <div className={cn('flex flex-col overflow-hidden rounded-lg', ELEV1)}>
        {/* on a short window (a laptop at 125 %: ~390 px of map) the wheel and the touchpad zoom, and the rest of
            the rail fits in one column above the attribution (i), clear of the legend */}
        <MapButton
          label="Zoom in"
          onClick={() => map?.zoomIn({ duration: flyMs(250) })}
          disabled={!map}
          className="max-sm:hidden [@media(max-height:760px)]:hidden"
        >
          <Plus />
        </MapButton>
        <MapButton
          label="Zoom out"
          onClick={() => map?.zoomOut({ duration: flyMs(250) })}
          disabled={!map}
          className="max-sm:hidden [@media(max-height:760px)]:hidden"
        >
          <Minus />
        </MapButton>
        <span className="mx-2 h-px bg-ink/10 max-sm:hidden [@media(max-height:760px)]:hidden" aria-hidden />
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
              'grid size-9 [@media(max-height:820px)]:size-8 max-sm:size-11 place-items-center rounded-lg transition-colors duration-(--duration-hover) outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-paper disabled:opacity-50',
              drawing ? 'border border-forest/40 bg-signal text-ink' : cn(ELEV1, 'text-ink-2 hover:text-ink'),
            )}
            aria-label={drawing ? 'Cancel drawing' : 'Draw an area'}
          >
            <PenLine className="size-[18px]" aria-hidden />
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
    <div className={cn('flex flex-col overflow-hidden rounded-lg', ELEV1)}>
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
                'grid size-9 [@media(max-height:820px)]:size-8 max-sm:size-11 place-items-center transition-colors duration-(--duration-hover) outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset [&_svg]:size-[18px]',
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
            'grid size-9 [@media(max-height:820px)]:size-8 place-items-center text-ink-2 transition-colors duration-(--duration-hover) outline-none hover:bg-sage hover:text-ink focus-visible:bg-sage focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:opacity-50 max-sm:size-11 [&_svg]:size-[18px]',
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

/** The legend, or (while a site is selected or an area is drawn) a small chip that opens it: the selected site and
 *  the drawn shape must not sit under it (critic CR-10). Each new site or drawing starts collapsed again. */
function MapLegend({ meta }: { meta: Meta }) {
  const selectedId = useUi((s) => s.selectedId);
  const drawing = useUi((s) => s.drawing);
  const [openFor, setOpenFor] = useState<string | null>(null);
  const collapsible = !!selectedId || drawing;
  const key = `${selectedId ?? ''}|${drawing}`;
  const expanded = !collapsible || openFor === key;
  return (
    <AnimatePresence initial={false} mode="wait">
      {expanded ? (
        <motion.div
          key="full"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, transition: { duration: DUR.small, ease: EASE_OUT } }}
          exit={{ opacity: 0, transition: { duration: 0.11, ease: EASE_EXIT } }}
        >
          <LegendCard meta={meta} onCollapse={collapsible ? () => setOpenFor(null) : undefined} />
        </motion.div>
      ) : (
        <motion.button
          key="chip"
          type="button"
          data-tour="legend"
          data-map-legend
          aria-expanded={false}
          onClick={() => setOpenFor(key)}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, transition: { duration: DUR.small, ease: EASE_OUT } }}
          exit={{ opacity: 0, transition: { duration: 0.11, ease: EASE_EXIT } }}
          className={cn(
            'pointer-events-auto flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-ink-2 transition-colors duration-(--duration-hover) outline-none hover:text-ink focus-visible:ring-2 focus-visible:ring-ring',
            CAPTION,
            ELEV1,
          )}
        >
          <Layers className="size-3.5 shrink-0 text-ink-3" aria-hidden />
          Legend
          <ChevronUp className="size-3.5 shrink-0 text-ink-3" aria-hidden />
        </motion.button>
      )}
    </AnimatePresence>
  );
}

function LegendCard({ meta, onCollapse }: { meta: Meta; onCollapse?: () => void }) {
  const show = useUi((s) => s.showPatches);
  const setShow = useUi((s) => s.setShowPatches);
  const colorBy = useUi((s) => s.colorBy);
  const setColorBy = useUi((s) => s.setColorBy);
  const period = useUi((s) => s.period);
  const overlay = useActiveOverlay(meta);
  const years = meta.years.loss;
  const colors = yearPalette(years, meta);

  return (
    <section
      data-tour="legend"
      data-map-legend
      aria-label="Legend"
      className={cn('pointer-events-auto w-[248px] rounded-xl p-3 max-sm:w-auto max-sm:max-w-[calc(100vw-96px)] max-sm:p-1.5', ELEV1)}
    >
      <div className="flex min-w-0 items-center gap-2">
        <Switch id="legend-patches" checked={show} onCheckedChange={setShow} className="data-checked:bg-forest" />
        <label htmlFor="legend-patches" className="line min-w-0 flex-1 cursor-pointer text-small font-semibold text-ink">
          Sites
        </label>
        <Segmented<ColorBy>
          // on the legend's paper: the sage track, small (26 px items)
          size="sm"
          surface="paper"
          label="Colour sites by"
          layoutId="legend-colorby"
          value={colorBy}
          onChange={setColorBy}
          options={[
            { value: 'year', label: 'Year' },
            { value: 'cause', label: 'Cause' },
          ]}
        />
        {onCollapse ? (
          <button
            type="button"
            onClick={onCollapse}
            aria-label="Collapse the legend"
            title="Collapse the legend"
            className="-mr-1 grid size-6 shrink-0 place-items-center rounded-md text-ink-3 transition-colors duration-(--duration-hover) outline-none hover:bg-sage hover:text-ink focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ChevronDown className="size-4" aria-hidden />
          </button>
        ) : null}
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
            {/* one height for both modes (two 16 px lines), so switching Year ↔ Cause does not move the legend */}
            <div className="mt-2.5 h-9">
              {colorBy === 'year' ? (
                <div className="pt-1">
                  {/* years outside the chosen period fade, like the grey bars of the timeline (critic CR-34) */}
                  <YearRamp items={years.map((y) => ({ color: colors[y], label: String(y), dim: y < period.from || y > period.to }))} />
                </div>
              ) : (
                <ul className="flex flex-wrap gap-x-3 gap-y-1">
                  {CAUSE_GROUP_ORDER.map((c) => (
                    <li key={c} className={cn('flex items-center gap-1.5 whitespace-nowrap text-ink-2', CAPTION)}>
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
            className="mt-3 border-t border-ink/10 pt-2.5"
          >
            {/* the server's title without "(product)" (critic CR-16) and without the overview-zoom note (in the
                tooltip, with the full title); wraps rather than being cut */}
            <p className="mb-1.5 text-caption font-semibold text-balance text-ink" title={overlay.title}>
              {layerTitle(overlay).split('. Overview zooms')[0]}
            </p>
            {/* a long server legend scrolls inside the block instead of pushing the legend up the map */}
            <div className="max-h-[72px] overflow-y-auto">
              <LayerLegend layer={overlay} />
            </div>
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
    <label className={cn('mt-2 flex h-6 min-w-0 items-center gap-2.5 text-ink-3 max-sm:h-11', CAPTION)}>
      <span className="shrink-0">Opacity</span>
      <input
        type="range"
        min={0}
        max={100}
        step={5}
        value={Math.round(value * 100)}
        onChange={(e) => setOpacity(id, Number(e.target.value) / 100)}
        className="h-1 w-[120px] shrink-0 cursor-pointer accent-forest max-sm:h-11 max-sm:w-auto max-sm:min-w-0 max-sm:flex-1"
        aria-label="Overlay opacity"
      />
      <span className="num w-9 shrink-0 text-right text-ink-2">{Math.round(value * 100)}%</span>
    </label>
  );
}

function Caption({ meta }: { meta: Meta }) {
  // Brief v1.1 §3.1: the server's caption as is (sensor, dates, CRS), always on the map. Its width stops where the
  // coordinates start (12 + 8 + the widest coordinates chip ~220 + 42 = 282 px), so at 1280 it fits in one line.
  const caption = meta.sensor?.caption?.trim();
  if (!caption) return null;
  return (
    <div
      data-map-caption
      className={cn(
        'absolute bottom-3 left-3 flex min-h-6 max-w-[calc(100%-282px)] items-center rounded-full px-2.5 py-1',
        ELEV1,
        'max-md:max-w-[calc(100%-4.5rem)] max-md:rounded-xl',
      )}
    >
      {/* phones: the caption wraps instead of being cut */}
      <p className={cn('line text-ink-2 max-md:whitespace-normal', CAPTION)} title={caption}>
        {caption}
      </p>
    </div>
  );
}

/** A readout, not a measurement: 4 decimals (~10 m) under the cursor; the site card copies the exact pair. */
const readLat = (v: number) => `${Math.abs(v).toFixed(4)}° ${v >= 0 ? 'N' : 'S'}`;
const readLon = (v: number) => `${Math.abs(v).toFixed(4)}° ${v >= 0 ? 'E' : 'W'}`;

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
    <div data-map-coords className={cn('absolute right-[42px] bottom-3 flex h-6 items-center gap-1 rounded-full px-2.5 max-md:hidden', ELEV1)} aria-hidden>
      {pos.cursor ? null : <span className={cn('text-ink-3', CAPTION)}>Centre</span>}
      {/* tracking after text-caption: Plex Mono keeps its own tight spacing */}
      <span className={cn('num whitespace-nowrap text-ink-2', CAPTION, 'tracking-[-0.01em]')}>
        {readLat(pos.lat)}, {readLon(pos.lng)}
      </span>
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
    <div className="mt-3 border-t border-ink/10 pt-2.5">
      {/* labels are read from dated pictures, not on the ground (copy.md C2) */}
      <p className="line mb-1.5 text-small font-semibold text-ink">Validation points: loss in the pictures?</p>
      <ul className={cn('flex flex-wrap gap-x-3 gap-y-1 text-ink-2', CAPTION)}>
        <li className="flex items-center gap-1.5">{dot(POINT_COLORS.yes, 'person')}yes</li>
        <li className="flex items-center gap-1.5">{dot(POINT_COLORS.no, 'person')}no</li>
        <li className="flex items-center gap-1.5">{dot(POINT_COLORS.unclear, 'person')}unclear</li>
        <li className="flex items-center gap-1.5">{dot(POINT_COLORS.yes, 'ai')}AI label</li>
        <li className="flex items-center gap-1.5">{dot('', 'none')}not labelled</li>
      </ul>
    </div>
  );
}
