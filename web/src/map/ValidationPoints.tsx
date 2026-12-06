// Validation points on the map (results/validation_points.csv via /api/validation-points): every point as a dot,
// coloured by its label (loss yes / no / unclear). A person's label is a solid dot; an AI label is a dark dot with
// a coloured ring (it is not validation); an unlabelled point is hollow. Click a dot for its record: a small card
// next to the dot that follows it while the map moves (not a fixed slot: the top-left belongs to the map notes).
// People's labels land during the night (DECISIONS §10): the row carries the label that counts (a person's when
// there is one, label_source "person"), so the card shows either the person's label or "No person label yet"
// without code changes; the data is re-read after a minute, so a long-open page picks the new labels up.
import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { X } from 'lucide-react';
import type { ExpressionSpecification, GeoJSONSource, MapLayerMouseEvent } from 'maplibre-gl';
import { useQuery } from '@tanstack/react-query';
import type * as GeoJSON from 'geojson';
import { BRAND } from '@/lib/colors';
import { DUR, EASE_OUT } from '@/lib/motion';
import { useMapInstance } from '@/map/mapRef';
import { useView } from '@/map/viewStore';

type Props = Record<string, string | null>;

// the Validation page's colours: lime = loss confirmed, magenta (--loss) = no loss, satellite grey = unclear
export const POINT_COLORS = { yes: BRAND.signal, no: '#df63a4', unclear: BRAND.satellite } as const;

const label = ['coalesce', ['get', 'label_loss'], ''] as unknown as ExpressionSpecification;
const color = ['match', label, 'yes', POINT_COLORS.yes, 'no', POINT_COLORS.no, 'unclear', POINT_COLORS.unclear, BRAND.ink] as unknown as ExpressionSpecification;
const isAi = ['==', ['get', 'label_source'], 'ai'] as unknown as ExpressionSpecification;
const unlabelled = ['==', label, ''] as unknown as ExpressionSpecification;

/** read only while the layer is on (the mock server has no such endpoint) */
export function useValidationPoints(enabled = true) {
  return useQuery({
    queryKey: ['validation-points'],
    queryFn: async () => {
      const r = await fetch('/api/validation-points');
      if (!r.ok) throw new Error(`validation points: ${r.status}`);
      return (await r.json()) as GeoJSON.FeatureCollection<GeoJSON.Point, Props>;
    },
    enabled,
    staleTime: 60_000,
    retry: false,
  });
}

const LOSS: Record<string, string> = { yes: 'Loss', no: 'No loss', unclear: 'Unclear' };
const lossText = (v: string | null | undefined) => (v ? (LOSS[v] ?? v) : '—');

/** how the point counts in the Validation scores (score.py categories) in plain words */
const COUNTED: Record<string, string> = {
  correct: 'Correct: loss',
  'correct negative': 'Correct: no loss',
  'false alarm': 'False alarm',
  miss: 'Missed loss',
  unclear: 'Unclear',
  'not scored': 'Left out',
};
const countedText = (v: string | null | undefined) => (v ? (COUNTED[v] ?? v.charAt(0).toUpperCase() + v.slice(1)) : '—');

type Picked = { p: Props; lngLat: [number, number]; x: number; y: number };

const CARD_W = 280;
const INSET = 12;

/** the card's spot next to its dot, kept inside the map */
function spot(x: number, y: number, W: number, H: number, h: number) {
  let left = x + 16;
  if (left + CARD_W > W - INSET) left = x - 16 - CARD_W;
  left = Math.max(INSET, left);
  const top = Math.max(INSET, Math.min(y - 24, H - h - INSET));
  return { left, top };
}

export function ValidationPoints() {
  const map = useMapInstance();
  const on = useView((s) => s.points);
  const q = useValidationPoints(on);
  const [picked, setPicked] = useState<Picked | null>(null);
  const cardRef = useRef<HTMLElement>(null);

  // MapLibre 6 rebuilds the style after a worker restart or a lost WebGL context; until it is back every addSource
  // throws "Style is not done loading" (pitch APP_ISSUES #1, it blanked the app): add the points once it is back
  const [styleN, setStyleN] = useState(0);
  useEffect(() => {
    if (!map || !q.data) return;
    const data = q.data;
    const apply = () => {
      const src = map.getSource('vpoints') as GeoJSONSource | undefined;
      if (src) return void src.setData(data);
      try {
        map.addSource('vpoints', { type: 'geojson', data });
        map.addLayer({
          id: 'vpoints',
          type: 'circle',
          source: 'vpoints',
          layout: { visibility: 'none' },
          paint: {
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 7, 4.5, 13, 8],
            // person: solid colour, ivory ring; AI label: dark dot with a ring in the label colour; unlabelled: hollow
            'circle-color': ['case', unlabelled, 'rgba(0,0,0,0)', isAi, BRAND.ink, color],
            'circle-stroke-color': ['case', unlabelled, BRAND.ivory, isAi, color, BRAND.ivory],
            'circle-stroke-width': ['case', isAi, 2.4, 1.6],
            'circle-pitch-alignment': 'viewport',
          },
        });
        setStyleN((n) => n + 1); // the visibility effect below re-applies on/off to the new layer
      } catch {
        map.once('style.load', apply);
      }
    };
    apply();
    // a rebuilt style drops the source: add it again (and re-apply visibility)
    const reload = () => apply();
    map.on('style.load', reload);
    return () => {
      map.off('style.load', apply);
      map.off('style.load', reload);
    };
  }, [map, q.data]);

  useEffect(() => {
    if (!map || !map.getLayer('vpoints')) return;
    map.setLayoutProperty('vpoints', 'visibility', on ? 'visible' : 'none');
    if (on) map.moveLayer('vpoints'); // on top of the sites
    if (!on) setPicked(null);
    const click = (e: MapLayerMouseEvent) => {
      const f = e.features?.[0];
      if (!f || f.geometry.type !== 'Point') return;
      setPicked({ p: f.properties as Props, lngLat: f.geometry.coordinates as [number, number], x: e.point.x, y: e.point.y });
    };
    const enter = () => (map.getCanvas().style.cursor = 'pointer');
    const leave = () => (map.getCanvas().style.cursor = '');
    map.on('click', 'vpoints', click);
    map.on('mouseenter', 'vpoints', enter);
    map.on('mouseleave', 'vpoints', leave);
    return () => {
      map.off('click', 'vpoints', click);
      map.off('mouseenter', 'vpoints', enter);
      map.off('mouseleave', 'vpoints', leave);
    };
  }, [map, on, q.data, styleN]);

  // the card follows its dot while the map moves; it closes when the dot leaves the map; Esc closes it
  useEffect(() => {
    if (!map || !picked) return;
    let raf = 0;
    // never cancel a pending frame: a camera that moves every frame would starve it
    const follow = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const el = cardRef.current;
        if (!el) return;
        const c = map.getContainer();
        const W = c.clientWidth;
        const H = c.clientHeight;
        const pt = map.project(picked.lngLat);
        if (pt.x < 0 || pt.x > W || pt.y < 0 || pt.y > H) {
          setPicked(null);
          return;
        }
        const { left, top } = spot(pt.x, pt.y, W, H, el.offsetHeight);
        el.style.left = `${left}px`;
        el.style.top = `${top}px`;
      });
    };
    follow();
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault(); // the card closes; the selected site stays
      setPicked(null);
    };
    map.on('move', follow);
    window.addEventListener('keydown', key, true);
    return () => {
      cancelAnimationFrame(raf);
      map.off('move', follow);
      window.removeEventListener('keydown', key, true);
    };
  }, [map, picked]);

  const rows = useMemo(() => {
    if (!picked) return [];
    const p = picked.p;
    const person = !!p.label_loss && p.label_source === 'person';
    const ai = !!p.label_loss && p.label_source === 'ai';
    return [
      ["Person's label", person ? lossText(p.label_loss) : 'No person label yet', !person],
      ...(ai ? [['AI label', `${lossText(p.label_loss)}, not validation`, false]] : []),
      ['District', p.district || '—', false],
      ['Zone', p.cell || p.design_stratum || '—', false],
      ['Archa map', p.v3 === '1' ? 'Marks loss' : p.v3 === '0' ? 'No loss' : '—', false],
      ['Counted as', countedText(p.v3_category), false],
    ] as [string, string, boolean][];
  }, [picked]);

  const first = picked && map ? spot(picked.x, picked.y, map.getContainer().clientWidth, map.getContainer().clientHeight, 232) : null;

  return (
    <AnimatePresence>
      {picked && first ? (
        <motion.section
          ref={cardRef}
          key={picked.p.point_id ?? 'p'}
          aria-label={`Validation point ${picked.p.point_id ?? ''}`}
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, transition: { duration: DUR.small } }}
          transition={{ duration: DUR.small, ease: EASE_OUT }}
          style={{ left: first.left, top: first.top, width: CARD_W }}
          className="elev-2 absolute z-20 rounded-xl p-3 text-small text-ink"
        >
          <div className="flex items-center gap-2">
            <span className="num inline-flex h-7 shrink-0 items-center rounded-full bg-ink px-3 text-small font-semibold text-bg">{picked.p.point_id}</span>
            <span className="line min-w-0 flex-1 font-semibold">Validation point</span>
            <button
              type="button"
              onClick={() => setPicked(null)}
              aria-label="Close"
              className="grid size-8 shrink-0 place-items-center rounded-full text-ink-3 transition-colors duration-(--duration-hover) hover:bg-surface-2 hover:text-ink"
            >
              <X className="size-4" />
            </button>
          </div>
          <dl className="mt-2 flex flex-col">
            {rows.map(([k, v, quiet]) => (
              <div key={k} className="flex h-8 min-w-0 items-center gap-3 border-t border-line first:border-t-0">
                <dt className="shrink-0 text-ink-3">{k}</dt>
                <dd className={`line min-w-0 flex-1 text-right ${quiet ? 'text-ink-3' : 'text-ink'}`} title={v}>
                  {v}
                </dd>
              </div>
            ))}
          </dl>
        </motion.section>
      ) : null}
    </AnimatePresence>
  );
}
