// Legend pieces for map layers. Legends come from meta.layers (server) with fallbacks in map/layers.ts.
import type { LayerInfo, LegendItem } from '@/api/types';
import { isHatch, isYearLegend, layerLegend } from '@/map/layers';

export function LayerLegend({ layer }: { layer: LayerInfo }) {
  const { items, kind } = layerLegend(layer);
  if (!items.length) return <p className="text-[11.5px] text-ink-3">No legend from the server</p>;
  if (isYearLegend(items)) return <YearRamp items={items.map((i) => ({ color: i.color, label: i.label || i.value }))} />;
  if (kind === 'gradient') return <Gradient items={items} />;
  return (
    <ul className="flex flex-wrap gap-x-3 gap-y-1">
      {items.map((i) => (
        <li key={i.value} className="flex items-center gap-1.5 text-[12px] whitespace-nowrap text-ink-2">
          <Swatch item={i} />
          {i.label}
        </li>
      ))}
    </ul>
  );
}

export function Swatch({ item }: { item: LegendItem }) {
  return isHatch(item) ? (
    <span className="hatch size-3 shrink-0 rounded-[3px] border border-ink/35" aria-hidden />
  ) : (
    // ring as strong as the hatch's border: light swatches (Hansen #f2f3ee) vanish on paper otherwise
    <span className="size-3 shrink-0 rounded-[3px] ring-1 ring-ink/35" style={{ backgroundColor: item.color }} aria-hidden />
  );
}

export function YearRamp({ items }: { items: { color: string; label: string }[] }) {
  return (
    <div>
      <div className="flex gap-[2px]" aria-hidden>
        {items.map((i) => (
          <span key={i.label} className="h-2.5 flex-1 first:rounded-l-full last:rounded-r-full" style={{ backgroundColor: i.color }} />
        ))}
      </div>
      <div className="mt-1 flex gap-[2px]">
        {items.map((i, k) => (
          <span key={i.label} className="num flex-1 text-center text-[11px] text-ink-3">
            {/* every year when they fit, else first, middle and last */}
            {items.length <= 7 || k === 0 || k === items.length - 1 || k === Math.floor(items.length / 2) ? i.label : ''}
          </span>
        ))}
      </div>
    </div>
  );
}

export function Gradient({ items }: { items: LegendItem[] }) {
  const mid = items.length % 2 === 1 ? items[(items.length - 1) / 2] : null;
  const ends = [items[0], mid, items[items.length - 1]].filter((i): i is LegendItem => !!i);
  return (
    <div>
      <div
        className="h-2.5 rounded-full ring-1 ring-ink/10"
        style={{ background: `linear-gradient(to right, ${items.map((i) => i.color).join(', ')})` }}
        aria-hidden
      />
      <div className="mt-1 flex justify-between text-[11px] text-ink-3">
        {ends.map((i) => (
          <span key={i.value} className="num whitespace-nowrap">
            {i.label}
          </span>
        ))}
      </div>
    </div>
  );
}
