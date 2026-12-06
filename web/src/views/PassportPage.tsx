// Site passport for inspectors: one printable A4 page per site, opened at #/site/<id>/passport (the card links
// here). Facts come from GET /api/patches/<id> and /api/meta; the pictures are the server's true-colour tiles.
// Wording (brief §8): the visit factors sit under "For the visit" as plain text with icons; no risk language
// next to a loss, every cause presumed until a field check.
import { useState, type ReactNode } from 'react';
import { ArrowLeft, Droplets, Mountain, Printer, Shield } from 'lucide-react';
import { useMeta, usePatchDetail } from '@/api/client';
import type { PatchProps } from '@/api/types';
import { TileSnapshot, pickZoom } from '@/components/passport/TileSnapshot';
import { ErrorState, LoadingState } from '@/components/States';
import { formatArea, formatDate, formatInt, formatLatLon, formatMeters, formatWater, formatYearWindow } from '@/lib/format';
import { polygonCentroid, type AreaGeometry } from '@/lib/geo';
import { cn } from '@/lib/utils';

const PRINT_CSS = `
@page { size: A4 portrait; margin: 10mm; }
@media print {
  html, body, #root { height: auto !important; overflow: visible !important; background: #fff !important; }
  aside[aria-label="Archa"], .maplibregl-map, [data-no-print] { display: none !important; }
  body * { visibility: hidden; }
  #passport, #passport * { visibility: visible; }
  #passport { position: absolute; left: 0; top: 0; width: 100%; margin: 0; padding: 0; box-shadow: none; border: 0; zoom: 0.84; break-inside: avoid; }
  #passport figure { break-inside: avoid; }
  main, main * { overflow: visible !important; }
  * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
}`;

/** Whole degrees everywhere (the card and the plain words round the same way). */
const degrees = (d: number | null | undefined) => (typeof d === 'number' ? `${d.toFixed(0)}°` : '—');

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 border-b border-ink/10 py-2">
      <dt className="text-[12px] leading-4 font-medium tracking-[0.01em] text-ink-3">{label}</dt>
      <dd className="line mt-1 text-[14px] leading-5 font-medium text-ink">{children}</dd>
    </div>
  );
}

/**
 * One factor for the visit: a 16 px icon and plain text, no chip. A factor that counts for the site's priority
 * (the team's `priority_reasons` logic) is set in ink, the others stay quiet.
 */
function VisitItem({ icon, on, children }: { icon: ReactNode; on: boolean; children: ReactNode }) {
  return (
    <li
      title={on ? 'Counts for the priority' : undefined}
      className={cn(
        'inline-flex min-w-0 items-center gap-1.5 text-[13px] leading-[18px] [&>svg]:size-4 [&>svg]:shrink-0',
        on ? 'font-semibold text-ink [&>svg]:text-ink' : 'font-medium text-ink-3 [&>svg]:text-ink-3',
      )}
    >
      {icon}
      <span>{children}</span>
    </li>
  );
}

export default function PassportPage({ id }: { id: string }) {
  const q = usePatchDetail(id);
  const meta = useMeta();
  return (
    // left-aligned at the page gutter like the other screens (spec v2 §2.3), not centred
    <div className="relative min-h-full bg-background px-6 pt-4 pb-10 max-lg:px-4 2xl:px-8 2xl:pt-6">
      <style>{PRINT_CSS}</style>
      <div data-no-print className="mb-4 flex max-w-[820px] items-center justify-between gap-3">
        <a
          href={`#/map?patch=${encodeURIComponent(id)}`}
          className="inline-flex h-9 items-center gap-2 rounded-full px-4 text-[14px] font-semibold text-ink-2 transition-colors duration-(--duration-hover) hover:bg-sage hover:text-ink"
        >
          <ArrowLeft className="size-4" aria-hidden />
          Back to the map
        </a>
        {/* secondary: printing is not the main path, and the page has no other primary */}
        <button
          type="button"
          onClick={() => window.print()}
          disabled={!q.data}
          className="inline-flex h-9 items-center gap-2 rounded-full border border-ink/20 bg-paper px-4 text-[14px] font-semibold text-ink transition-[background-color,transform] duration-(--duration-hover) hover:bg-sage active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50"
        >
          <Printer className="size-4" aria-hidden />
          Print passport
        </button>
      </div>
      {q.isError ? (
        <div className="max-w-[820px]">
          <ErrorState title={`Couldn't load site ${id}`} error={q.error} onRetry={() => void q.refetch()} />
        </div>
      ) : !q.data ? (
        <div className="max-w-[820px]">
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
      className="flex max-w-[820px] flex-col gap-5 rounded-3xl border border-ink/10 bg-paper p-6 sm:p-9"
    >
      <header className="flex items-start justify-between gap-4 border-b-2 border-ink pb-4">
        <div className="min-w-0">
          <p className="text-[13px] leading-[18px] font-bold text-forest">Archa site passport</p>
          <h1 className="num mt-1 text-[length:clamp(30px,calc(1.25vw_+_14px),38px)] leading-[1.2] font-semibold tracking-[-0.025em] whitespace-nowrap text-ink">
            {p.id}
          </h1>
          <p className="mt-1 text-[16px] leading-6 font-bold text-balance text-ink">{p.cause_label || p.presumed_cause}</p>
        </div>
        <div className="shrink-0 text-right text-[12px] leading-4 text-ink-3">
          <p>Printed {today}</p>
          <p className="mt-1">Method v3</p>
        </div>
      </header>

      <p className="rounded-xl bg-signal px-5 py-3 text-[14px] leading-5 font-bold text-ink">
        Presumed from satellite pictures. Field check needed.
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
            {typeof p.elev_m === 'number' ? `${formatInt(p.elev_m)} m` : '—'}, {degrees(p.slope_deg)}
          </span>
        </Fact>
        <Fact label="To water, to road">
          <span className="num">
            {formatWater(p.dist_water_m)}, {formatMeters(p.dist_road_m)}
          </span>
        </Fact>
        <Fact label="Second AI model (AlphaEarth)">
          {p.ai_tier ? (
            <>
              {strong ? 'Strong' : 'Weak'} change, <span className="num">{p.ai_change?.toFixed(3) ?? '—'}</span>
            </>
          ) : (
            'not computed'
          )}
        </Fact>
      </dl>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <h2 id="passport-visit" className="text-[12px] leading-4 font-semibold tracking-[0.01em] text-ink-3">
          For the visit
        </h2>
        <ul aria-labelledby="passport-visit" className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <VisitItem icon={<Mountain aria-hidden />} on={reasons.includes('slope')}>
            Slope <span className="num">{degrees(p.slope_deg)}</span>
          </VisitItem>
          <VisitItem icon={<Droplets aria-hidden />} on={reasons.includes('water')}>
            Water <span className="num">{formatWater(p.dist_water_m)}</span> away
          </VisitItem>
          <VisitItem icon={<Shield aria-hidden />} on={!!p.protected_area}>
            {p.protected_area ? 'Inside a protected area' : 'Outside protected areas'}
          </VisitItem>
        </ul>
        {typeof p.dw_trees_drop === 'number' ? (
          <p className="text-[12px] leading-4 text-ink-3 sm:ml-auto">
            {/* a drop is stored as a positive number; a probability itself is never negative (critic CR-13) */}
            Dynamic World tree probability {p.dw_trees_drop >= 0 ? 'fell' : 'rose'} by{' '}
            <span className="num">{Math.abs(p.dw_trees_drop).toFixed(2)}</span>{' '}
            <span className="num">
              ({years[0]}→{years[1]})
            </span>
          </p>
        ) : null}
      </div>

      <div className="grid grid-cols-2 gap-4">
        {[
          { t: before, y: years[0] },
          { t: after, y: years[1] },
        ].map((x) => (
          <figure key={x.y} className="m-0 min-w-0">
            <TileSnapshot key={tz} geometry={geometry} template={x.t} z={z} tz={tz} onFail={fail} label={`Summer ${x.y}, true colour, site outlined`} />
            <figcaption className="mt-2 text-[12px] leading-4 text-ink-2">
              <span className="num font-semibold text-ink">Summer {x.y}</span>
            </figcaption>
          </figure>
        ))}
      </div>
      {sensor ? <p className="-mt-3 text-[12px] leading-4 text-ink-3">{sensor}. Dashed lime line: the mapped site.</p> : null}

      <section aria-labelledby="passport-inspector" className="rounded-xl border-[1.5px] border-dashed border-ink/60 p-5">
        <h2 id="passport-inspector" className="text-[14px] leading-5 font-bold text-ink">
          Inspector
        </h2>
        <div className="mt-3 grid grid-cols-2 gap-x-6 gap-y-4 text-[12px] leading-4 text-ink-3">
          <p className="border-b border-ink/30 pb-1">Date of visit</p>
          <p className="border-b border-ink/30 pb-1">Name</p>
        </div>
        <p className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-[13px] leading-[18px] text-ink-2">
          <span>☐ Trees cut or cleared</span>
          <span>☐ No loss</span>
          <span>☐ Cannot tell</span>
          <span>Cause seen: ______________</span>
        </p>
        <div className="mt-4 flex flex-col gap-6 text-[12px] leading-4 text-ink-3">
          <p className="border-b border-ink/30 pb-1">Notes</p>
          <p className="border-b border-ink/30 pb-1">&nbsp;</p>
          <p className="border-b border-ink/30 pb-1">&nbsp;</p>
          <p className="w-1/2 border-b border-ink/30 pb-1">Signature</p>
        </div>
      </section>
    </article>
  );
}
