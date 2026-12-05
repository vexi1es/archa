// Site passport for inspectors: one printable A4 page per site, opened at #/site/<id>/passport (the card links
// here). Facts come from GET /api/patches/<id> and /api/meta; the pictures are the server's true-colour tiles.
import { useState, type ReactNode } from 'react';
import { ArrowLeft, Printer, TriangleAlert } from 'lucide-react';
import { useMeta, usePatchDetail } from '@/api/client';
import type { PatchProps } from '@/api/types';
import { TileSnapshot, pickZoom } from '@/components/passport/TileSnapshot';
import { ErrorState, LoadingState } from '@/components/States';
import { Button } from '@/components/ui/button';
import { formatArea, formatDate, formatLatLon, formatMeters, formatWater, formatYearWindow } from '@/lib/format';
import { polygonCentroid, type AreaGeometry } from '@/lib/geo';
import { cn } from '@/lib/utils';

const PRINT_CSS = `
@page { size: A4 portrait; margin: 10mm; }
@media print {
  html, body, #root { height: auto !important; overflow: visible !important; background: #fff !important; }
  aside[aria-label="Archa"], .maplibregl-map, [data-no-print] { display: none !important; }
  body * { visibility: hidden; }
  #passport, #passport * { visibility: visible; }
  #passport { position: absolute; left: 0; top: 0; width: 100%; margin: 0; padding: 0; box-shadow: none; zoom: 0.84; break-inside: avoid; }
  main, main * { overflow: visible !important; }
  * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
}`;

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 border-b border-ink/10 py-2">
      <dt className="text-[11.5px] leading-4 font-semibold text-ink-3">{label}</dt>
      <dd className="line mt-0.5 text-[14px] leading-5 font-bold text-ink">{children}</dd>
    </div>
  );
}

function Chip({ on, children }: { on: boolean; children: ReactNode }) {
  return (
    <span
      className={cn(
        'inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-[12.5px] font-bold whitespace-nowrap',
        on ? 'bg-sage text-ink' : 'text-ink-3 ring-1 ring-ink/15',
      )}
    >
      {on ? <TriangleAlert className="size-3.5 text-[#b4570f]" aria-hidden /> : null}
      {children}
    </span>
  );
}

export default function PassportPage({ id }: { id: string }) {
  const q = usePatchDetail(id);
  const meta = useMeta();
  return (
    <div className="relative min-h-full bg-background px-4 py-6 sm:px-8 lg:py-10">
      <style>{PRINT_CSS}</style>
      <div data-no-print className="mx-auto mb-5 flex max-w-[820px] items-center justify-between gap-3">
        <a
          href={`#/map?patch=${encodeURIComponent(id)}`}
          className="inline-flex h-11 items-center gap-2 rounded-full px-4 text-[14px] font-semibold text-ink-2 transition-colors duration-(--duration-hover) hover:bg-sage hover:text-ink focus-visible:ring-2 focus-visible:ring-forest/50 focus-visible:outline-none"
        >
          <ArrowLeft className="size-4" aria-hidden />
          Back to the map
        </a>
        <Button onClick={() => window.print()} className="h-11 rounded-full px-5 text-[14px] font-semibold" disabled={!q.data}>
          <Printer aria-hidden />
          Print passport
        </Button>
      </div>
      {q.isError ? (
        <div className="mx-auto max-w-[820px]">
          <ErrorState title={`Couldn't load site ${id}`} error={q.error} onRetry={() => void q.refetch()} />
        </div>
      ) : !q.data ? (
        <div className="mx-auto max-w-[820px]">
          <LoadingState rows={8} label="Loading the site" />
        </div>
      ) : (
        <Sheet
          p={q.data.feature.properties as PatchProps}
          geometry={q.data.feature.geometry as AreaGeometry}
          before={meta.data?.layers.find((l) => l.id === `truecolor_${meta.data?.years.base ?? 2018}`)?.tiles ?? '/tiles/truecolor_2018/{z}/{x}/{y}.png'}
          after={
            meta.data?.layers.find((l) => l.id === `truecolor_${Math.max(...(meta.data?.years.loss ?? [2025]))}`)?.tiles ??
            '/tiles/truecolor_2025/{z}/{x}/{y}.png'
          }
          sensor={meta.data?.sensor.caption || ''}
          years={[meta.data?.years.base ?? 2018, Math.max(...(meta.data?.years.loss ?? [2025]))]}
        />
      )}
    </div>
  );
}

function Sheet({
  p,
  geometry,
  before,
  after,
  sensor,
  years,
}: {
  p: PatchProps;
  geometry: AreaGeometry;
  before: string;
  after: string;
  sensor: string;
  years: [number, number];
}) {
  const [lon, lat] = polygonCentroid(geometry);
  // both pictures share one zoom; a tile that is not cached (offline) steps both out one level, down to 12
  const [z] = useState(() => pickZoom(geometry));
  const [tz, setTz] = useState(z);
  const fail = () => setTz((x) => Math.max(12, z - 3, Math.min(x, tz) - 1));
  const reasons = (p.priority_reasons || '').toLowerCase();
  const strong = p.ai_tier === 'high';
  // local date (the laptop's time zone), not UTC
  const d = new Date();
  const today = formatDate(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
  return (
    <article
      id="passport"
      className="mx-auto flex max-w-[820px] flex-col gap-5 rounded-3xl bg-paper p-6 shadow-[0_1px_0_rgb(11_13_12/0.06),0_18px_40px_-28px_rgb(11_13_12/0.35)] sm:p-9"
    >
      <header className="flex items-start justify-between gap-4 border-b-2 border-ink pb-4">
        <div className="min-w-0">
          <p className="text-[13px] leading-5 font-bold text-forest">Archa site passport</p>
          <h1 className="num mt-1 text-[26px] leading-none font-semibold tracking-[-0.03em] whitespace-nowrap text-ink sm:text-[36px]">{p.id}</h1>
          <p className="mt-2 text-[16px] leading-6 font-extrabold text-balance text-ink">{p.cause_label || p.presumed_cause}</p>
        </div>
        <div className="shrink-0 text-right text-[12px] leading-5 text-ink-3">
          <p>Printed {today}</p>
          <p>Method v3</p>
        </div>
      </header>

      <p className="rounded-2xl bg-signal px-5 py-3 text-[15px] leading-6 font-extrabold text-ink">
        Presumed from satellite evidence. Requires a field check.
      </p>

      <dl className="grid grid-cols-1 gap-x-6 min-[480px]:grid-cols-2 sm:grid-cols-3">
        <Fact label="Coordinates (centre)">
          <span className="num">{formatLatLon(lon, lat)}</span>
        </Fact>
        <Fact label="District">{p.district ?? 'not known'}</Fact>
        <Fact label="Protected area">{p.protected_area ?? 'none'}</Fact>
        <Fact label="Loss year">
          <span className="num">{p.year}</span>
        </Fact>
        <Fact label="Seen between">
          <span className="num">{formatYearWindow(p.year_window)}</span>
        </Fact>
        <Fact label="Area">
          <span className="num">{formatArea(p.area)}</span>
        </Fact>
        <Fact label="Elevation, slope">
          <span className="num">
            {p.elev_m ?? '–'} m, {p.slope_deg !== null ? `${p.slope_deg.toFixed(0)}°` : '–'}
          </span>
        </Fact>
        <Fact label="To water, to road">
          <span className="num">
            {formatWater(p.dist_water_m)}, {formatMeters(p.dist_road_m)}
          </span>
        </Fact>
        <Fact label="AI evidence (AlphaEarth)">
          {p.ai_tier ? (
            <>
              {strong ? 'Strong' : 'Weak'} change, <span className="num">{p.ai_change?.toFixed(3) ?? '–'}</span>
            </>
          ) : (
            'not computed'
          )}
        </Fact>
      </dl>

      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-1 text-[12.5px] font-semibold text-ink-3">Risk</span>
        <Chip on={reasons.includes('slope')}>Slope {p.slope_deg !== null ? `${p.slope_deg.toFixed(0)}°` : '–'}</Chip>
        <Chip on={reasons.includes('water')}>Water {formatWater(p.dist_water_m)}</Chip>
        <Chip on={!!p.protected_area}>{p.protected_area ? 'Protected area' : 'Outside protected areas'}</Chip>
        {typeof p.dw_trees_drop === 'number' ? (
          <span className="ml-auto text-[12.5px] text-ink-3">
            Dynamic World tree probability <span className="num">−{p.dw_trees_drop.toFixed(2)}</span>
          </span>
        ) : null}
      </div>

      <div className="grid grid-cols-2 gap-4">
        {[
          { t: before, y: years[0] },
          { t: after, y: years[1] },
        ].map((x) => (
          <figure key={x.y} className="m-0 min-w-0">
            <TileSnapshot key={tz} geometry={geometry} template={x.t} z={z} tz={tz} onFail={fail} label={`Summer ${x.y}, true colour, site outlined`} />
            <figcaption className="mt-1.5 text-[12.5px] leading-5 text-ink-2">
              <span className="num font-semibold text-ink">Summer {x.y}</span>
            </figcaption>
          </figure>
        ))}
      </div>
      {sensor ? <p className="-mt-3 text-[11.5px] leading-4 text-ink-3">{sensor}. Dashed lime line: the mapped site.</p> : null}

      <section aria-label="Inspector" className="rounded-2xl border-2 border-dashed border-ink/25 p-5">
        <p className="text-[15px] font-extrabold text-ink">Inspector</p>
        <div className="mt-3 grid grid-cols-2 gap-x-6 gap-y-4 text-[12.5px] text-ink-3">
          <p className="border-b border-ink/30 pb-1">Date of visit</p>
          <p className="border-b border-ink/30 pb-1">Name</p>
        </div>
        <p className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-[13px] text-ink-2">
          <span>☐ Trees cut or cleared</span>
          <span>☐ No loss</span>
          <span>☐ Cannot tell</span>
          <span>Cause seen: ______________</span>
        </p>
        <div className="mt-4 flex flex-col gap-6 text-[12.5px] text-ink-3">
          <p className="border-b border-ink/30 pb-1">Notes</p>
          <p className="border-b border-ink/30 pb-1">&nbsp;</p>
          <p className="border-b border-ink/30 pb-1">&nbsp;</p>
          <p className="w-1/2 border-b border-ink/30 pb-1">Signature</p>
        </div>
      </section>
    </article>
  );
}
