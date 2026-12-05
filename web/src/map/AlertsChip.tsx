// Near-real-time alerts (experimental): the latest check from results/alerts/latest.json via /api/alerts/latest.
// The chip opens a small panel with what was checked, the alert funnel, the candidates ("Show on map" flies there and
// marks the place with a dashed ivory ring, never a loss-site look), and whether the message was sent or only
// printed. Every number comes from the file. `alerts=1` in the hash opens the panel (deep links, tour steps).
// Nothing renders when the server answers 204 (no check has run).
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Marker } from 'maplibre-gl';
import { BellDot, ChevronDown, Crosshair, X } from 'lucide-react';
import { useView } from '@/map/viewStore';
import { useQuery } from '@tanstack/react-query';
import { Segmented } from '@/components/Segmented';
import { formatDate, formatInt } from '@/lib/format';
import { EASE_OUT, flyMs } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useMapInstance } from '@/map/mapRef';

interface Stage {
  n: number;
  area_ha: number;
}
interface Candidate {
  id?: string;
  area_ha: number;
  lon: number;
  lat: number;
  mean_drop?: number;
}
interface Acquisition {
  district: string;
  date: string;
  status?: string;
  reason?: string | null;
  confirm_date?: string | null;
  n_new?: number;
  funnel?: { single_date?: Stage; two_dates?: Stage; tree_land?: Stage; size_floor?: Stage };
  candidates?: Candidate[];
  min_alert_ha?: number;
}
interface Latest {
  mode?: string;
  generated_at?: string;
  disclaimer?: string;
  method?: { season?: string; min_alert_ha?: number };
  acquisitions?: Acquisition[];
  messages?: string[];
  delivery?: { district: string; date: string; channel: string; sent: boolean; detail?: string }[];
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "06-01..08-15" → "1 Jun – 15 Aug" */
function season(s?: string): string | null {
  const m = /^(\d\d)-(\d\d)\.\.(\d\d)-(\d\d)$/.exec(s ?? '');
  if (!m) return null;
  return `${Number(m[2])} ${MONTHS[Number(m[1]) - 1]} – ${Number(m[4])} ${MONTHS[Number(m[3]) - 1]}`;
}
const ha1 = (x: number) => `${x.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} ha`;
const SHEET = 'rounded-2xl border bg-paper shadow-[0_18px_40px_-18px_rgb(11_13_12/0.45)]';

export function AlertsChip() {
  const q = useQuery({
    queryKey: ['alerts-latest'],
    queryFn: async () => {
      const r = await fetch('/api/alerts/latest');
      if (r.status === 204 || !r.ok) return null;
      return (await r.json()) as Latest;
    },
    staleTime: 5 * 60_000,
    retry: false,
  });
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  // `alerts=1` in the hash opens the panel (read here only: the shared deep-link code stays untouched)
  useEffect(() => {
    const check = () => {
      if (/[?&]alerts=1(?:&|$)/.test(window.location.hash)) setOpen(true);
      // in a tour every step is a whole view: the next step without alerts=1 closes the panel
      else if (useView.getState().touring) setOpen(false);
    };
    check();
    window.addEventListener('hashchange', check);
    return () => window.removeEventListener('hashchange', check);
  }, []);
  // Esc and a click outside close it
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    const down = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('keydown', key);
    window.addEventListener('pointerdown', down);
    return () => {
      window.removeEventListener('keydown', key);
      window.removeEventListener('pointerdown', down);
    };
  }, [open]);

  const a = q.data;
  const acq = a?.acquisitions?.filter((x) => x && x.district && x.date) ?? [];
  if (!a || !acq.length) return null;
  const date = acq[0].date;
  const newTotal = acq.reduce((s, x) => s + (x.n_new ?? 0), 0);

  return (
    <div ref={rootRef} className="pointer-events-auto absolute top-[112px] left-3 z-20 max-sm:top-[104px]">
      <button
        type="button"
        data-tour="alerts-chip"
        aria-expanded={open}
        aria-controls="alerts-panel"
        onClick={() => setOpen((o) => !o)}
        className={cn(
          'flex h-8 max-w-[min(420px,calc(100vw-6rem))] items-center gap-2 rounded-full border bg-paper/92 px-3 text-[12px] text-ink-2 shadow-[0_6px_18px_-10px_rgb(11_13_12/0.35)] backdrop-blur-md transition-colors duration-(--duration-hover) outline-none hover:bg-paper focus-visible:ring-2 focus-visible:ring-ring max-sm:h-11',
          open && 'bg-paper text-ink',
        )}
      >
        <BellDot className="size-3.5 shrink-0 text-forest" aria-hidden />
        <span className="line min-w-0">
          Alerts check, scene of {formatDate(date)}: <span className="font-semibold text-ink tabular-nums">{formatInt(newTotal)}</span>{' '}
          {newTotal === 1 ? 'candidate' : 'candidates'}
        </span>
        <ChevronDown className={cn('size-3.5 shrink-0 transition-transform duration-(--duration-panel)', open && 'rotate-180')} aria-hidden />
      </button>
      <AnimatePresence>{open ? <Panel a={a} acq={acq} onClose={() => setOpen(false)} /> : null}</AnimatePresence>
    </div>
  );
}

function Panel({ a, acq, onClose }: { a: Latest; acq: Acquisition[]; onClose: () => void }) {
  const touringNow = useView((st) => st.touring);
  const [district, setDistrict] = useState(acq.find((x) => (x.n_new ?? 0) > 0)?.district ?? acq[0].district);
  const x = acq.find((d) => d.district === district) ?? acq[0];
  const f = x.funnel ?? {};
  const minHa = x.min_alert_ha ?? a.method?.min_alert_ha ?? null;
  const rows = [
    { label: 'Drop on this date alone', s: f.single_date },
    { label: x.confirm_date ? `Also on ${formatDate(x.confirm_date)}` : 'Seen on two dates', s: f.two_dates },
    { label: 'On tree land', s: f.tree_land },
    { label: minHa !== null ? `${minHa} ha or more` : 'Large enough', s: f.size_floor },
  ];
  const delivery = a.delivery?.find((d) => d.district === x.district && d.date === x.date);
  const message = a.messages?.find((m) => m.includes(x.district));
  const sea = season(a.method?.season);
  const map = useMapInstance();
  const marker = useRef<Marker | null>(null);
  useEffect(() => () => void marker.current?.remove(), []);

  const show = (c: Candidate) => {
    if (!map) return;
    marker.current?.remove();
    const el = document.createElement('div');
    el.setAttribute('aria-hidden', 'true');
    // a candidate, not a loss site: dashed ivory ring with an ink halo, no fill, no lime
    el.style.cssText =
      'width:46px;height:46px;border-radius:9999px;border:2.5px dashed #f2f3ee;box-shadow:0 0 0 1.5px rgb(11 13 12 / .55), inset 0 0 0 1.5px rgb(11 13 12 / .55);pointer-events:none';
    marker.current = new Marker({ element: el }).setLngLat([c.lon, c.lat]).addTo(map);
    // keep the place clear of the panel: on wide screens it covers the left 390 px, on phones the lower half
    const phone = window.matchMedia('(max-width: 639px)').matches;
    const padding = phone ? { top: 40, bottom: Math.round(window.innerHeight * 0.5), left: 20, right: 20 } : { top: 40, bottom: 40, left: 400, right: 60 };
    map.flyTo({ center: [c.lon, c.lat], zoom: Math.max(map.getZoom(), 14), padding, duration: flyMs(1200), essential: true });
    // on a phone the sheet covers the map: it steps aside so the flight is seen
    if (phone) onClose();
  };

  return (
    <motion.section
      id="alerts-panel"
      data-tour="alerts-panel"
      aria-label="Alerts check"
      // grows from the chip: one move, 360 ms
      initial={{ opacity: 0, scale: 0.92, y: -6 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.96, y: -4, transition: { duration: 0.18 } }}
      transition={{ duration: 0.36, ease: EASE_OUT }}
      style={{ transformOrigin: 'top left' }}
      className={cn(
        SHEET,
        // never below the map card: at most the map's height minus the chip row (the list scrolls inside)
        'mt-2 flex max-h-[min(620px,calc(100dvh-220px),var(--archa-map-h,620px))] w-[372px] flex-col overflow-hidden',
        // in a tour the caption bar holds the bottom of the map: the sheet ends above it
        touringNow && 'max-h-[min(620px,calc(var(--archa-map-h,620px)-150px))]',
        'max-sm:fixed max-sm:inset-x-2 max-sm:bottom-2 max-sm:mt-0 max-sm:max-h-[78dvh] max-sm:w-auto',
      )}
    >
      <header className="flex items-start gap-3 border-b px-4 pt-3.5 pb-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px] leading-5 font-extrabold text-ink">Alerts check</h2>
          <p className="mt-0.5 text-[12px] leading-[18px] text-ink-3">
            {a.mode === 'replay' ? 'Replay of' : 'Check of'} the Sentinel-2 scene of {formatDate(x.date)}
            {a.mode === 'replay' && sea ? `: the watcher runs in the season (${sea}), so it replays a summer scene.` : '.'}
          </p>
        {(x as Acquisition & { truncated?: boolean; n_raw?: number }).truncated ? (
          // honest about coverage: the replay stopped at the raw-polygon cap, so only part of the district was read
          <p className="mt-1 text-[12px] leading-[18px] text-ink-3">
            A partial run: the list stops at the first{' '}
            {((x as Acquisition & { n_raw?: number }).n_raw ?? 3000).toLocaleString('en-US')} raw polygons, so{' '}
            {x.district === 'Bostanlyk' ? 'the eastern 43 % of Bostanlyk' : `part of ${x.district}`} was not assessed and
            these counts are a lower bound.
          </p>
        ) : null}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close alerts"
          className="-mt-1 -mr-1.5 grid size-9 shrink-0 place-items-center rounded-full text-ink-3 outline-none hover:bg-sage hover:text-ink focus-visible:ring-2 focus-visible:ring-ring max-sm:size-11"
        >
          <X className="size-4" aria-hidden />
        </button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-3 pb-4">
        {acq.length > 1 ? (
          <Segmented
            label="District"
            layoutId="alerts-district"
            value={district}
            onChange={setDistrict}
            options={acq.map((d) => ({ value: d.district, label: d.district }))}
          />
        ) : null}

        {x.status !== 'assessed' ? (
          <p className="mt-3 text-[13.5px] text-ink-2">No assessment{x.reason ? `: ${x.reason}` : ''}.</p>
        ) : (
          <dl className="mt-3 grid grid-cols-[minmax(0,1fr)_auto_auto] items-baseline gap-x-3 gap-y-1">
            {rows.map((r, i) => {
              const last = i === rows.length - 1;
              return (
                <div key={r.label} className="contents">
                  <dt className={cn('line text-[12px]', last ? 'font-semibold text-ink' : 'text-ink-3')}>{r.label}</dt>
                  <dd className={cn('text-right tabular-nums', last ? 'text-[15px] font-extrabold text-forest' : 'text-[13.5px] text-ink-2')}>
                    {r.s ? formatInt(r.s.n) : '—'}
                  </dd>
                  <dd className="text-right text-[12px] text-ink-3 tabular-nums">{r.s ? ha1(r.s.area_ha) : ''}</dd>
                </div>
              );
            })}
          </dl>
        )}

        {x.candidates?.length ? (
          <ul className="mt-3 flex flex-col border-t">
            {x.candidates.map((c, i) => (
              <li key={c.id ?? i} className="flex min-w-0 items-center gap-3 border-b py-2">
                <span className="w-5 shrink-0 text-[12px] text-ink-3 tabular-nums">{i + 1}</span>
                <div className="min-w-0 flex-1">
                  <p className="line text-[13.5px] font-semibold text-ink tabular-nums">
                    {ha1(c.area_ha)}
                    {typeof c.mean_drop === 'number' ? (
                      <span className="font-normal text-ink-3"> NDVI {c.mean_drop.toFixed(2).replace('-', '−')}</span>
                    ) : null}
                  </p>
                  <p className="line num text-[11px] text-ink-3">
                    {c.lat.toFixed(5)}, {c.lon.toFixed(5)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => show(c)}
                  className="flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-[12px] font-semibold text-ink outline-none hover:bg-sage focus-visible:ring-2 focus-visible:ring-ring max-sm:h-11"
                >
                  <Crosshair className="size-3.5" aria-hidden />
                  Show on map
                </button>
              </li>
            ))}
          </ul>
        ) : x.status === 'assessed' ? (
          <p className="mt-3 text-[13.5px] text-ink-2">No candidates on tree land at this size.</p>
        ) : null}

        <p className="mt-3 text-[12px] leading-[18px] text-ink-2">
          <span className="font-semibold text-ink">{a.disclaimer || 'Candidates, none validated'}.</span>{' '}
          {delivery ? (delivery.sent ? `Message sent (${delivery.channel}).` : `Message not sent: ${delivery.channel === 'dry_run' ? 'dry run' : delivery.channel}${delivery.detail ? `, ${delivery.detail}` : ''}.`) : null}
        </p>
        {message ? (
          <details className="group mt-2 rounded-xl bg-sage/70 px-3 py-2 text-[12px] text-ink-2">
            <summary className="cursor-pointer font-semibold text-ink outline-none select-none focus-visible:ring-2 focus-visible:ring-ring">
              Message text
            </summary>
            <pre className="mt-2 max-h-48 overflow-auto font-sans text-[11px] leading-[16px] whitespace-pre-wrap text-ink-2">{message}</pre>
          </details>
        ) : null}
        <p className="mt-3 text-[11px] text-ink-3">
          Experimental. How it works: <span className="num">docs/alerts.md</span>
        </p>
      </div>
    </motion.section>
  );
}
