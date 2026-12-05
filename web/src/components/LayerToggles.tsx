// Layers (brief §3.1, §4): loss patches (colour by year or cause), overlays from meta.layers with their
// legends, and the true-colour background. Nothing here is hard-coded: ids, titles and legends come from meta.
import type { ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useMeta } from '@/api/client';
import type { LayerInfo, LegendItem, Meta } from '@/api/types';
import { OneLine } from '@/components/OneLine';
import { Segmented } from '@/components/Segmented';
import { EmptyState, ErrorState, LoadingState } from '@/components/States';
import { Switch } from '@/components/ui/switch';
import { CAUSES, CAUSE_ORDER, yearPalette } from '@/lib/colors';
import { DUR, EASE_OUT } from '@/lib/motion';
import { defaultBasemap, isBasemap, isDivergingLegend, isNoData, isYearLegend } from '@/map/layers';
import { useUi, type ColorBy } from '@/store/ui';

export function LayerToggles() {
  const meta = useMeta();
  return (
    <section aria-labelledby="layers-title" className="border-t pt-5">
      <h2 id="layers-title" className="text-[15px] font-bold text-ivory">
        Layers
      </h2>
      {meta.error ? (
        <ErrorState error={meta.error} onRetry={() => void meta.refetch()} title="Layers didn't load" />
      ) : !meta.data ? (
        <LoadingState label="Loading layers" rows={4} className="mt-3" />
      ) : (
        <LayerList meta={meta.data} />
      )}
    </section>
  );
}

function LayerList({ meta }: { meta: Meta }) {
  const overlays = meta.layers.filter((l) => !isBasemap(l));
  const basemaps = meta.layers.filter(isBasemap);
  return (
    <div className="mt-2 flex flex-col">
      <PatchesRow meta={meta} />
      {overlays.map((l) => (
        <OverlayRow key={l.id} layer={l} />
      ))}
      {basemaps.length ? (
        <BasemapRow layers={basemaps} meta={meta} />
      ) : (
        <EmptyState title="No satellite background" reason="The server lists no true-colour layers" />
      )}
    </div>
  );
}

function PatchesRow({ meta }: { meta: Meta }) {
  const show = useUi((s) => s.showPatches);
  const setShow = useUi((s) => s.setShowPatches);
  const colorBy = useUi((s) => s.colorBy);
  const setColorBy = useUi((s) => s.setColorBy);
  const years = meta.years.loss;
  const colors = yearPalette(years, meta);

  return (
    <div className="py-2">
      <div className="flex min-w-0 items-center gap-3">
        <Switch id="layer-patches" checked={show} onCheckedChange={setShow} />
        <label htmlFor="layer-patches" className="line min-w-0 flex-1 cursor-pointer text-[13.5px] font-semibold text-ivory">
          Loss patches
        </label>
        <Segmented<ColorBy>
          label="Colour loss patches by"
          layoutId="seg-colorby"
          value={colorBy}
          onChange={setColorBy}
          options={[
            { value: 'year', label: 'Year' },
            { value: 'cause', label: 'Cause' },
          ]}
        />
      </div>
      <Collapse open={show}>
        {colorBy === 'year' ? (
          <YearRamp items={years.map((y) => ({ color: colors[y], label: String(y) }))} />
        ) : (
          <ul className="flex flex-wrap gap-x-3 gap-y-1">
            {CAUSE_ORDER.map((c) => {
              const s = CAUSES[c];
              return (
                <li key={c} className="flex items-center gap-1.5 text-[12px] whitespace-nowrap text-mist">
                  <s.icon className="size-3.5" style={{ color: s.color }} aria-hidden />
                  {s.label}
                </li>
              );
            })}
          </ul>
        )}
      </Collapse>
    </div>
  );
}

function OverlayRow({ layer }: { layer: LayerInfo }) {
  const on = useUi((s) => !!s.overlays[layer.id]);
  const setOverlay = useUi((s) => s.setOverlay);
  const id = `layer-${layer.id}`;
  return (
    <div className="py-2">
      <div className="flex min-w-0 items-center gap-3">
        <Switch id={id} checked={on} onCheckedChange={(v) => setOverlay(layer.id, v)} />
        <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer">
          <OneLine text={layer.title} className="text-[13.5px] font-semibold text-ivory" />
        </label>
      </div>
      <Collapse open={on}>
        <Legend layer={layer} />
      </Collapse>
    </div>
  );
}

function BasemapRow({ layers, meta }: { layers: LayerInfo[]; meta: Meta }) {
  const pref = useUi((s) => s.basemap);
  const setBasemap = useUi((s) => s.setBasemap);
  const value = pref ?? defaultBasemap(meta) ?? layers[0].id;
  return (
    <div className="mt-2 flex min-w-0 items-center gap-3 border-t pt-3">
      <span className="line min-w-0 flex-1 text-[13.5px] font-semibold text-ivory">True colour</span>
      <Segmented
        label="True colour background"
        layoutId="seg-basemap"
        value={value}
        onChange={setBasemap}
        options={layers.map((l) => ({
          value: l.id,
          label: /\b(?:19|20)\d{2}\b/.exec(l.title)?.[0] ?? l.title,
          ariaLabel: l.title,
        }))}
      />
    </div>
  );
}

function Collapse({ open, children }: { open: boolean; children: ReactNode }) {
  return (
    <AnimatePresence initial={false}>
      {open ? (
        <motion.div
          key="legend"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ duration: DUR.panel, ease: EASE_OUT }}
          className="overflow-hidden"
        >
          {/* indented to the label: switch 32 px + gap 12 px */}
          <div className="pt-2 pl-11">{children}</div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

function Legend({ layer }: { layer: LayerInfo }) {
  const items = layer.legend;
  if (!items.length) return null;
  if (isYearLegend(items)) return <YearRamp items={items.map((i) => ({ color: i.color, label: i.label || i.value }))} />;
  if (isDivergingLegend(layer)) return <Gradient items={items} />;
  return (
    <ul className="flex flex-wrap gap-x-3 gap-y-1">
      {items.map((i) => (
        <li key={i.value} className="flex items-center gap-1.5 text-[12px] whitespace-nowrap text-mist">
          <Swatch item={i} />
          {i.label}
        </li>
      ))}
    </ul>
  );
}

function Swatch({ item }: { item: LegendItem }) {
  return isNoData(item) ? (
    <span className="hatch size-3 shrink-0 rounded-[3px] border border-ivory/35" aria-hidden />
  ) : (
    <span className="size-3 shrink-0 rounded-[3px]" style={{ backgroundColor: item.color }} aria-hidden />
  );
}

function YearRamp({ items }: { items: { color: string; label: string }[] }) {
  return (
    <div>
      <div className="flex gap-[2px]" aria-hidden>
        {items.map((i) => (
          <span
            key={i.label}
            className="h-2 flex-1 first:rounded-l-full last:rounded-r-full"
            style={{ backgroundColor: i.color }}
          />
        ))}
      </div>
      <div className="mt-1 flex gap-[2px]">
        {items.map((i) => (
          <span key={i.label} className="num flex-1 text-center text-[10px] text-satellite">
            {i.label}
          </span>
        ))}
      </div>
    </div>
  );
}

function Gradient({ items }: { items: LegendItem[] }) {
  const mid = items.length % 2 === 1 ? items[(items.length - 1) / 2] : null;
  const ends = [items[0], mid, items[items.length - 1]].filter((i): i is LegendItem => !!i);
  return (
    <div>
      <div
        className="h-2 rounded-full"
        style={{ background: `linear-gradient(to right, ${items.map((i) => i.color).join(', ')})` }}
        aria-hidden
      />
      <div className="mt-1 flex justify-between text-[10.5px] text-satellite">
        {ends.map((i) => (
          <span key={i.value} className="num whitespace-nowrap">
            {i.label}
          </span>
        ))}
      </div>
    </div>
  );
}
