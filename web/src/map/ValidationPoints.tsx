// Validation points on the map (results/validation_points.csv via /api/validation-points): every point as a dot,
// coloured by its label (loss yes / no / unclear). A person's label is a solid dot; an AI-read label is a dark
// dot with a coloured ring (it is not validation); an unlabelled point is hollow. Click a dot for its record.
import { useEffect, useMemo, useState } from 'react';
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

export function useValidationPoints() {
  return useQuery({
    queryKey: ['validation-points'],
    queryFn: async () => {
      const r = await fetch('/api/validation-points');
      if (!r.ok) throw new Error(`validation points: ${r.status}`);
      return (await r.json()) as GeoJSON.FeatureCollection<GeoJSON.Point, Props>;
    },
    staleTime: Infinity,
  });
}

const sourceText = (p: Props) =>
  !p.label_loss ? 'Not labelled yet' : p.label_source === 'ai' ? 'AI-read label, not validation' : `Labelled by a person${p.labeler ? ` (${p.labeler})` : ''}`;

export function ValidationPoints() {
  const map = useMapInstance();
  const on = useView((s) => s.points);
  const q = useValidationPoints();
  const [picked, setPicked] = useState<Props | null>(null);

  useEffect(() => {
    if (!map || !q.data) return;
    if (!map.getSource('vpoints')) {
      map.addSource('vpoints', { type: 'geojson', data: q.data });
      map.addLayer({
        id: 'vpoints',
        type: 'circle',
        source: 'vpoints',
        layout: { visibility: 'none' },
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 7, 4.5, 13, 8],
          // person: solid colour, ivory ring; AI-read: dark dot with a ring in the label colour; unlabelled: hollow
          'circle-color': ['case', unlabelled, 'rgba(0,0,0,0)', isAi, BRAND.ink, color],
          'circle-stroke-color': ['case', unlabelled, BRAND.ivory, isAi, color, BRAND.ivory],
          'circle-stroke-width': ['case', isAi, 2.4, 1.6],
          'circle-pitch-alignment': 'viewport',
        },
      });
    } else (map.getSource('vpoints') as GeoJSONSource).setData(q.data);
  }, [map, q.data]);

  useEffect(() => {
    if (!map || !map.getLayer('vpoints')) return;
    map.setLayoutProperty('vpoints', 'visibility', on ? 'visible' : 'none');
    if (on) map.moveLayer('vpoints'); // on top of the sites
    if (!on) setPicked(null);
    const click = (e: MapLayerMouseEvent) => {
      const f = e.features?.[0];
      if (f) setPicked(f.properties as Props);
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
  }, [map, on, q.data]);

  const rows = useMemo(
    () =>
      picked
        ? ([
            ['Label', picked.label_loss ? `Loss: ${picked.label_loss}` : '—'],
            ['Who', sourceText(picked)],
            ['District', picked.district],
            ['Stratum', picked.cell ?? picked.design_stratum],
            ['Archa map (v3)', picked.v3 === '1' ? 'marks loss' : picked.v3 === '0' ? 'no loss' : '—'],
            ['Scored as', picked.v3_category],
          ] as [string, string | null | undefined][])
        : [],
    [picked],
  );

  return (
    <AnimatePresence>
      {picked ? (
        <motion.section
          key={picked.point_id ?? 'p'}
          aria-label={`Validation point ${picked.point_id}`}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 8 }}
          transition={{ duration: DUR.panel, ease: EASE_OUT }}
          className="absolute top-16 left-3 z-20 w-[268px] rounded-2xl border bg-paper/95 p-3 shadow-[0_10px_30px_-12px_rgb(11_13_12/0.45)] backdrop-blur-md"
        >
          <div className="flex items-center gap-2">
            <span className="num rounded-full bg-ink px-2.5 py-0.5 text-[12.5px] font-semibold text-ivory">{picked.point_id}</span>
            <span className="line min-w-0 flex-1 text-[12.5px] font-semibold text-ink-2">Validation point</span>
            <button type="button" onClick={() => setPicked(null)} aria-label="Close" className="grid size-7 place-items-center rounded-full text-ink-3 hover:bg-sage hover:text-ink">
              <X className="size-4" />
            </button>
          </div>
          <dl className="mt-2 flex flex-col">
            {rows.map(([k, v]) => (
              <div key={k} className="flex h-7 min-w-0 items-center gap-3 border-t border-ink/[0.07] text-[12.5px] first:border-t-0">
                <dt className="shrink-0 text-ink-3">{k}</dt>
                <dd className="line min-w-0 flex-1 text-right text-ink" title={v ?? ''}>
                  {v || '—'}
                </dd>
              </div>
            ))}
          </dl>
        </motion.section>
      ) : null}
    </AnimatePresence>
  );
}
