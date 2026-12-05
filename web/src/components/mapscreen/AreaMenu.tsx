// Area picker in the map header (brief §3.3): both districts, one district, a protected area, a drawn polygon or
// the map view. It only writes useUi().area; the headline, the map mask, the Loss sites list and the export all
// read that one value, so they always agree.
import { useState, type ReactNode } from 'react';
import { Check, ChevronDown, MapPin, PenLine, SquareDashed, X, type LucideIcon } from 'lucide-react';
import { useMeta } from '@/api/client';
import type { ExportArea } from '@/api/types';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { formatArea } from '@/lib/format';
import { bboxPolygon, polygonAreaHa } from '@/lib/geo';
import { areaLabel, featureNames } from '@/lib/select';
import { cn } from '@/lib/utils';
import { useMapInstance } from '@/map/mapRef';
import { viewBBox } from '@/map/view';
import { useUi } from '@/store/ui';

const same = (a: ExportArea | null, b: ExportArea | null) =>
  a === b ||
  (!!a && !!b && a.type === b.type && (a.type === 'district' || a.type === 'protected_area') && 'name' in b && a.name === b.name);

export function AreaMenu() {
  const meta = useMeta();
  const map = useMapInstance();
  const area = useUi((s) => s.area);
  const setArea = useUi((s) => s.setArea);
  const startDrawing = useUi((s) => s.startDrawing);
  const drawing = useUi((s) => s.drawing);
  const [open, setOpen] = useState(false);

  const districts = featureNames(meta.data?.districts);
  const parks = featureNames(meta.data?.protected_areas);
  const both = districts.length ? districts.join(' + ') : areaLabel(null);
  const custom = area?.type === 'polygon' || area?.type === 'view' ? area : null;
  const label = area ? areaLabel(area) : both;

  const pick = (a: ExportArea | null) => {
    setArea(a);
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          data-tour="area"
          type="button"
          disabled={!meta.data}
          className={cn(
            'flex h-9 max-w-[280px] min-w-0 items-center gap-2 rounded-full border max-sm:h-11 max-sm:min-w-[136px] bg-paper pr-2.5 pl-3 text-[13.5px] font-semibold text-ink transition-[background-color,border-color] duration-(--duration-hover) outline-none hover:border-ink/25 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 aria-expanded:border-ink/30 aria-expanded:bg-sage',
            custom && 'border-forest/40 bg-signal/25',
          )}
          aria-label={`Area: ${label}`}
        >
          <MapPin className="size-4 shrink-0 text-forest" aria-hidden />
          <span className="line min-w-0">
            {meta.data ? (
              area ? (
                label
              ) : (
                // on phones "Bostanlyk + Zaamin" cuts to "Bostanlyk …", which names one district only
                <>
                  <span className="max-sm:hidden">{label}</span>
                  <span className="sm:hidden">Both districts</span>
                </>
              )
            ) : meta.isError ? (
              'Areas did not load'
            ) : (
              'Loading areas'
            )}
          </span>
          <ChevronDown className="size-4 shrink-0 text-ink-3" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={8} className="w-[288px] gap-0 rounded-2xl border-0 bg-paper p-1.5 shadow-[0_18px_40px_-18px_rgb(11_13_12/0.45)] ring-1 ring-ink/10">
        <Item active={area === null} onClick={() => pick(null)} hint="Whole study area">
          {both}
        </Item>
        {districts.length ? (
          <Group label="Districts">
            {districts.map((d) => {
              const a: ExportArea = { type: 'district', name: d };
              return (
                <Item key={d} active={same(area, a)} onClick={() => pick(a)}>
                  {d}
                </Item>
              );
            })}
          </Group>
        ) : null}
        {parks.length ? (
          <Group label="Protected areas">
            {parks.map((p) => {
              const a: ExportArea = { type: 'protected_area', name: p };
              return (
                <Item key={p} active={same(area, a)} onClick={() => pick(a)}>
                  {p}
                </Item>
              );
            })}
          </Group>
        ) : null}

        <div className="mx-2 my-1.5 h-px bg-ink/10" role="separator" />

        <Item
          icon={PenLine}
          active={custom?.type === 'polygon'}
          disabled={!map || drawing}
          onClick={() => {
            setOpen(false);
            startDrawing(false);
          }}
          hint="Click corners on the map"
        >
          {custom?.type === 'polygon' ? 'Redraw the area' : 'Draw an area'}
        </Item>
        <Item
          icon={SquareDashed}
          active={custom?.type === 'view'}
          disabled={!map}
          onClick={() => map && pick({ type: 'view', bbox: viewBBox(map) })}
          hint="What you see on the map now"
        >
          {custom?.type === 'view' ? 'Update to the map view' : 'Use the map view'}
        </Item>
        {custom ? (
          <>
            <p className="line px-3 pt-1.5 pb-1 text-[12px] text-ink-3">
              {areaLabel(custom)}:{' '}
              <span className="num text-ink-2">
                {formatArea(polygonAreaHa(custom.type === 'polygon' ? custom.geometry : bboxPolygon(custom.bbox)))}
              </span>
            </p>
            <Item icon={X} onClick={() => pick(null)}>
              Clear {areaLabel(custom).toLowerCase()}
            </Item>
          </>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="mt-1">
      <p className="caps px-3 pt-2 pb-1 text-[11px] text-forest">{label}</p>
      {children}
    </div>
  );
}

function Item({
  children,
  active = false,
  onClick,
  icon: Icon,
  hint,
  disabled,
}: {
  children: ReactNode;
  active?: boolean;
  onClick: () => void;
  icon?: LucideIcon;
  hint?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-current={active || undefined}
      className={cn(
        'flex min-h-9 w-full min-w-0 items-center gap-2.5 rounded-xl px-3 py-1.5 text-left text-[13.5px] transition-colors duration-(--duration-hover) outline-none hover:bg-sage focus-visible:bg-sage focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-45',
        active ? 'font-semibold text-ink' : 'text-ink-2',
      )}
    >
      {Icon ? <Icon className="size-4 shrink-0 text-ink-3" aria-hidden /> : null}
      <span className="min-w-0 flex-1">
        <span className="line block">{children}</span>
        {hint ? <span className="line block text-[12px] font-normal text-ink-3">{hint}</span> : null}
      </span>
      {active ? (
        <span className="grid size-5 shrink-0 place-items-center rounded-full bg-signal text-ink" aria-hidden>
          <Check className="size-3" strokeWidth={3} />
        </span>
      ) : null}
    </button>
  );
}
