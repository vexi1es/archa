// Area picker (brief §3.3): both districts, one district, a protected area, a drawn polygon or the map view.
// Shown under Filters and inside the export dialog (`compact`). It only writes useUi().area; the summary, the
// Loss sites list, the map mask and the export all read that one value, so they always agree.
import { useState } from 'react';
import { PenLine, SquareDashed, X } from 'lucide-react';
import type { Map as MlMap } from 'maplibre-gl';
import { useMeta } from '@/api/client';
import type { ExportArea } from '@/api/types';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { bboxPolygon, polygonAreaHa, type BBox } from '@/lib/geo';
import { areaLabel, featureNames } from '@/lib/select';
import { cn } from '@/lib/utils';
import { useMapInstance } from '@/map/mapRef';
import { useUi } from '@/store/ui';

const ALL = 'all';
const CUSTOM = 'custom';

/**
 * A drawn shape's size in km², rounded to 2 significant digits ("≈ 4,000 km²", "≈ 0.42 km²"): never hectares
 * with 2 decimals, which read like a loss figure (lead decision 1, critic CR-19).
 */
function shapeSize(ha: number): string {
  const km2 = ha / 100;
  if (!Number.isFinite(km2) || km2 <= 0) return '—';
  return `≈ ${Number(km2.toPrecision(2)).toLocaleString('en-US', { maximumFractionDigits: 3 })} km²`;
}

/** Draw / Map view: quiet paper buttons; the one in use takes a Signal Lime tint, like the drawn area's lime line. */
const TOOL =
  'h-9 min-w-0 rounded-xl border-ink/15 bg-paper text-[13.5px] font-semibold text-ink duration-(--duration-hover) hover:border-ink/30 hover:bg-sage active:scale-[0.98]';
const TOOL_ON = 'border-lime-ink/30 bg-signal/45 text-lime-ink hover:bg-signal/60';

/** Select value of an area: "all", "district:Bostanlyk", "protected_area:…", or "custom" (drawn / view). */
function toValue(area: ExportArea | null): string {
  if (!area) return ALL;
  if (area.type === 'district' || area.type === 'protected_area') return `${area.type}:${area.name}`;
  return CUSTOM;
}

function fromValue(v: string): ExportArea | null | undefined {
  if (v === ALL) return null;
  const i = v.indexOf(':');
  const type = v.slice(0, i);
  const name = v.slice(i + 1);
  if (i > 0 && (type === 'district' || type === 'protected_area')) return { type, name };
  return undefined; // "custom" is shown, not picked
}

/** The visible map as [W, S, E, N], rounded to ~1 m. */
export function viewBBox(map: MlMap): BBox {
  const b = map.getBounds();
  const r = (x: number) => Math.round(x * 1e5) / 1e5;
  return [r(Math.max(-180, b.getWest())), r(Math.max(-85, b.getSouth())), r(Math.min(180, b.getEast())), r(Math.min(85, b.getNorth()))];
}

export function AreaPicker({ compact = false }: { compact?: boolean }) {
  const meta = useMeta();
  const map = useMapInstance();
  const area = useUi((s) => s.area);
  const setArea = useUi((s) => s.setArea);
  const startDrawing = useUi((s) => s.startDrawing);
  const drawing = useUi((s) => s.drawing);
  const districts = featureNames(meta.data?.districts);
  const parks = featureNames(meta.data?.protected_areas);
  const both = districts.length ? districts.join(' + ') : areaLabel(null);
  const custom = area?.type === 'polygon' || area?.type === 'view' ? area : null;
  const value = toValue(area);
  // The options are built only while the list is open. Closed, Radix renders every option into a hidden
  // fragment just to show the chosen one's text, which lengthened the export dialog's first render
  // (~60 ms in dev); the trigger is given the chosen area's name directly instead.
  const [listOpen, setListOpen] = useState(false);
  const valueLabel = value === ALL ? both : custom ? areaLabel(custom) : value.slice(value.indexOf(':') + 1);

  return (
    <div className="flex flex-col gap-2">
      <Select
        value={value}
        onValueChange={(v) => {
          const a = fromValue(v);
          if (a !== undefined) setArea(a);
        }}
        open={listOpen}
        onOpenChange={setListOpen}
        disabled={!meta.data}
      >
        <SelectTrigger
          aria-label="Area"
          className="w-full min-w-0 rounded-xl data-[size=default]:h-10 border-ink/15 bg-paper pr-2.5 pl-3 text-[13.5px] font-semibold text-ink transition-colors duration-(--duration-hover) hover:border-ink/30 data-[state=open]:border-forest/50"
        >
          <SelectValue placeholder={meta.isError ? 'Areas did not load' : 'Loading areas'}>{valueLabel}</SelectValue>
        </SelectTrigger>
        <SelectContent position="popper" className="max-h-80 rounded-xl">
          {listOpen ? (
            <>
              <SelectItem value={ALL}>{both}</SelectItem>
              {districts.length ? (
                <SelectGroup>
                  <SelectLabel>Districts</SelectLabel>
                  {districts.map((d) => (
                    <SelectItem key={d} value={`district:${d}`}>
                      {d}
                    </SelectItem>
                  ))}
                </SelectGroup>
              ) : null}
              {parks.length ? (
                <SelectGroup>
                  <SelectLabel>Protected areas</SelectLabel>
                  {parks.map((p) => (
                    <SelectItem key={p} value={`protected_area:${p}`}>
                      {p}
                    </SelectItem>
                  ))}
                </SelectGroup>
              ) : null}
              {custom ? (
                <>
                  <SelectSeparator />
                  <SelectItem value={CUSTOM} disabled>
                    {areaLabel(custom)}
                  </SelectItem>
                </>
              ) : null}
            </>
          ) : null}
        </SelectContent>
      </Select>

      <div className="grid grid-cols-2 gap-2">
        <Button
          variant="outline"
          size="sm"
          className={cn(TOOL, custom?.type === 'polygon' && TOOL_ON)}
          onClick={() => startDrawing(compact)}
          disabled={!map || drawing}
          aria-pressed={custom?.type === 'polygon'}
        >
          <PenLine aria-hidden />
          <span className="line">{drawing ? 'Drawing' : custom?.type === 'polygon' ? 'Redraw' : 'Draw area'}</span>
        </Button>
        <Button
          variant="outline"
          size="sm"
          className={cn(TOOL, custom?.type === 'view' && TOOL_ON)}
          onClick={() => map && setArea({ type: 'view', bbox: viewBBox(map) })}
          disabled={!map}
          title="Use the part of the map you see now"
          aria-pressed={custom?.type === 'view'}
        >
          <SquareDashed aria-hidden />
          <span className="line">{custom?.type === 'view' ? 'Update view' : 'Map view'}</span>
        </Button>
      </div>

      {custom ? (
        <div className="flex h-8 min-w-0 items-center gap-2 rounded-xl bg-paper/70 pr-1 pl-3 text-[12px] text-ink-2">
          <span className="line min-w-0 flex-1">
            {areaLabel(custom)}:{' '}
            <span className="num font-medium text-ink">
              {shapeSize(polygonAreaHa(custom.type === 'polygon' ? custom.geometry : bboxPolygon(custom.bbox)))}
            </span>
          </span>
          <Button
            variant="ghost"
            size="sm"
            className="h-6 shrink-0 rounded-lg px-2 font-semibold text-ink-3 hover:bg-sage hover:text-ink"
            onClick={() => setArea(null)}
            aria-label={`Clear ${areaLabel(custom).toLowerCase()}`}
          >
            <X aria-hidden />
            Clear
          </Button>
        </div>
      ) : null}
    </div>
  );
}
