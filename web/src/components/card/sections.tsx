// Content sections of the patch card (brief §3.2 items 2, 3, 6, 7), in the pitch-deck language.
// All of them read PatchProps, which the list already has; only the checklist waits for the detail.
import { memo, type ReactNode } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { motion } from 'motion/react';
import { Check, Copy, History, Info, Navigation, TriangleAlert, X } from 'lucide-react';
import { toast } from 'sonner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { Cause, ChecklistItem, Level, PatchDetail, PatchProps } from '@/api/types';
import { Facts, PriorityBadge, Section, rise, type Fact } from '@/components/card/parts';
import {
  CONF_LABEL,
  copyText,
  formatScore,
  ruleMeaning,
  splitReasons,
  typographicMinus,
} from '@/components/card/text';
import { OneLine } from '@/components/OneLine';
import { Sketch, type SketchName } from '@/components/sketch';
import { EmptyState, ErrorState, LoadingState } from '@/components/States';
import { Skeleton } from '@/components/ui/skeleton';
import { CAUSES, causeLabel } from '@/lib/colors';
import { coordsForCopy, formatArea, formatFixed, formatInt, formatLatLon, formatMeters, formatPercent, formatWater, WATER_NOTE } from '@/lib/format';
import { DUR, EASE_OUT } from '@/lib/motion';
import { cn } from '@/lib/utils';

export type DetailQuery = Pick<UseQueryResult<PatchDetail>, 'data' | 'isPending' | 'isError' | 'error' | 'refetch'>;

/** Loading, error with Retry, or the content (fading in), for the parts that need GET /api/patches/{id}. */
export function WithDetail({
  q,
  what,
  rows = 3,
  children,
}: {
  q: DetailQuery;
  /** "checks", "series": used in the loading and error texts */
  what: string;
  rows?: number;
  children: (d: PatchDetail) => ReactNode;
}) {
  if (q.isPending) return <LoadingState label={`Loading the ${what}`} rows={rows} />;
  if (q.isError || !q.data) {
    return <ErrorState error={q.error} onRetry={() => void q.refetch()} title={`Couldn't load the ${what}`} />;
  }
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: DUR.panel, ease: EASE_OUT }}>
      {children(q.data)}
    </motion.div>
  );
}

/**
 * One line with an ellipsis; the full text shows as the browser's tooltip, and only when the line is cut.
 * For the short priority reasons, which mount at the click: OneLine builds a tooltip per row, and six of them
 * cost the card-opening task ~30 ms in dev.
 */
function CutText({ text, className }: { text: string; className?: string }) {
  return (
    <span
      className={cn('line block', className)}
      onPointerEnter={(e) => {
        const el = e.currentTarget;
        el.title = el.scrollWidth > el.clientWidth + 1 ? text : '';
      }}
    >
      {text}
    </span>
  );
}

const LEVELS: readonly Level[] = ['High', 'Medium', 'Low'];
const levelOf = (v: unknown): Level | null =>
  LEVELS.find((l) => l.toLowerCase() === String(v ?? '').toLowerCase()) ?? null;

/** Memoised: the detail query settling (often mid-flight) does not re-render these rows. */
export const PrioritySection = memo(function PrioritySection({ p }: { p: PatchProps }) {
  const level = levelOf(p.priority_level);
  const reasons = splitReasons(p.priority_reasons);
  return (
    <Section title="Priority" tour="priority">
      <div className="flex min-w-0 items-center gap-3">
        <PriorityBadge level={level} />
        <p className="ml-auto flex shrink-0 items-baseline gap-1.5">
          <span className="text-[12px] font-semibold text-ink-3">Score</span>
          <span className="num text-[24px] leading-none font-semibold tracking-tight text-forest">
            {formatScore(p.priority_score)}
          </span>
        </p>
      </div>
      {reasons.length ? (
        // the ready-made priority_reasons string, item by item; the points add up to the score
        <ul aria-label="Priority reasons" className="mt-3 flex flex-col">
          {reasons.map((r, i) => (
            <motion.li
              key={i}
              {...rise(i)}
              className="flex h-7 min-w-0 items-center gap-3 border-t border-ink/[0.07] text-[13.5px] leading-5"
            >
              <CutText text={r.label} className="min-w-0 flex-1 text-ink-2" />
              {r.points ? <span className="num shrink-0 font-medium text-ink">{r.points}</span> : null}
            </motion.li>
          ))}
        </ul>
      ) : null}
      <p className="line mt-2 text-[12px] text-ink-3">Priority is a rule-based label, not validated.</p>
    </Section>
  );
});

/** The deck's hand-drawn picture for each presumed cause. */
const CAUSE_SKETCH: Record<Cause, SketchName> = {
  logging: 'logging',
  fire: 'fire',
  natural_degradation: 'degradation',
};

/**
 * Memoised like PrioritySection. `hold`: the card is still sliding in or the map is still flying, so the checks
 * wait in a skeleton of their final size (the rows are counted from the detail once it is in).
 */
export const CauseSection = memo(function CauseSection({
  p,
  detail,
  hold = false,
}: {
  p: PatchProps;
  detail: DetailQuery;
  hold?: boolean;
}) {
  const known = Object.hasOwn(CAUSES, String(p.presumed_cause));
  const construction = p.cause_group ? p.cause_group === 'construction' : p.cause_detail === 'construction';
  // clearing for construction has its own picture in the deck (a house by a new track)
  const sketch: SketchName = construction ? 'construction' : known ? CAUSE_SKETCH[p.presumed_cause] : 'presumed';
  const conf = Object.hasOwn(CONF_LABEL, String(p.cause_conf)) ? CONF_LABEL[p.cause_conf] : null;
  const loaded = detail.data && Array.isArray(detail.data.checklist) ? detail.data.checklist : null;
  const checks = hold ? null : loaded;
  const met = checks ? checks.filter((c) => c?.passed).length : 0;

  return (
    <Section title="Presumed cause" tour="cause">
      <div className="flex min-w-0 items-center gap-3.5">
        <Sketch name={sketch} size={56} />
        <div className="min-w-0 flex-1">
          {/* the cause as we state it; the task's own class stays visible, small */}
          <p className="text-[15px] leading-[22px] font-extrabold text-balance text-ink">{causeLabel(p)}</p>
          {conf ? <p className="line text-[12px] leading-5 text-ink-3">{conf}</p> : null}
        </div>
      </div>

      <div className="mt-5 mb-2 flex h-5 min-w-0 items-center gap-3">
        <h4 className="line min-w-0 flex-1 text-[12px] font-bold text-ink-2">Conditions checked</h4>
        {checks?.length ? (
          <span className="shrink-0 text-[12px] text-ink-3">
            <span className="num">{met}</span> of <span className="num">{checks.length}</span> met
          </span>
        ) : null}
      </div>
      {hold || detail.isPending ? (
        <ChecklistSkeleton rows={loaded?.length || 4} />
      ) : (
        <WithDetail q={detail} what="checks" rows={4}>
          {(d) => <Checklist items={Array.isArray(d.checklist) ? d.checklist : []} />}
        </WithDetail>
      )}
    </Section>
  );
});

const SKELETON_WIDTHS = [58, 46, 64, 52, 40] as const;

/** The checklist's own box with skeleton rows, so nothing below moves when the rows arrive. */
function ChecklistSkeleton({ rows }: { rows: number }) {
  return (
    <div role="status" aria-label="Loading the checks" className="flex flex-col rounded-xl bg-sage/70 px-3 py-0.5">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex h-8 min-w-0 items-center gap-2.5 border-t border-ink/[0.07] first:border-t-0">
          <Skeleton className="size-[18px] shrink-0 rounded-full bg-sage-2" style={{ animationDelay: `${i * 110}ms` }} />
          <Skeleton
            className="h-3 rounded-full bg-sage-2"
            style={{ width: `${SKELETON_WIDTHS[i % SKELETON_WIDTHS.length]}%`, animationDelay: `${i * 110}ms` }}
          />
        </div>
      ))}
    </div>
  );
}

function Checklist({ items }: { items: ChecklistItem[] }) {
  if (!items.length) {
    return <EmptyState title="No checks recorded" reason="The run sent an empty checklist for this site." />;
  }
  return (
    <ul className="flex flex-col rounded-xl bg-sage/70 px-3 py-0.5">
      {items.map((c, i) => (
        <motion.li
          key={i}
          {...rise(i)}
          className="flex h-8 min-w-0 items-center gap-2.5 border-t border-ink/[0.07] text-[13.5px] first:border-t-0"
        >
          <span
            aria-hidden
            className={cn(
              'grid size-[18px] shrink-0 place-items-center rounded-full',
              c.passed ? 'bg-forest text-ivory' : 'border border-ink/25 text-ink-3',
            )}
          >
            {c.passed ? <Check className="size-3" strokeWidth={3.25} /> : <X className="size-2.5" strokeWidth={3} />}
          </span>
          <span className="sr-only">{c.passed ? 'Met:' : 'Not met:'}</span>
          {/* the rule stays as experts read it; its plain meaning is on hover */}
          <span className="flex min-w-0 flex-1" title={ruleMeaning(String(c.rule ?? '')) ?? undefined}>
            <OneLine
              text={typographicMinus(String(c.rule ?? '').replace(/<=/g, '≤').replace(/>=/g, '≥'))}
              className={cn('min-w-0 flex-1', c.passed ? 'text-ink' : 'text-ink-3')}
            />
          </span>
          <span className={cn('num shrink-0 text-[12px]', c.passed ? 'text-ink' : 'text-ink-3')}>
            {typographicMinus(String(c.value ?? '—'))}
          </span>
        </motion.li>
      ))}
    </ul>
  );
}

const withUnit = (s: string, unit: string) => (s === '—' ? s : `${s}${unit}`);

export function PlaceSection({ p, centre }: { p: PatchProps; centre: [number, number] | null }) {
  const rows: Fact[] = [
    {
      label: 'Centre',
      value: centre ? <OneLine text={formatLatLon(centre[0], centre[1])} className="num" /> : '—',
    },
    { label: 'District', value: <OneLine text={p.district || '—'} /> },
    { label: 'Protected area', value: <OneLine text={p.protected_area || 'Outside protected areas'} /> },
    { label: 'Elevation', value: <span className="num">{withUnit(formatInt(p.elev_m), ' m')}</span> },
    { label: 'Slope', value: <span className="num">{withUnit(formatFixed(p.slope_deg, 1), '°')}</span> },
    { label: 'Nearest road', value: <span className="num">{formatMeters(p.dist_road_m)}</span> },
    { label: 'Nearest water', value: <span className="num" title={WATER_NOTE}>{formatWater(p.dist_water_m)}</span> },
  ];
  return (
    <Section title="Place">
      <Facts rows={rows} />
    </Section>
  );
}

export function HansenSection({ p }: { p: PatchProps }) {
  const share = typeof p.hansen_overlap === 'number' && Number.isFinite(p.hansen_overlap) ? p.hansen_overlap : 0;
  const year = typeof p.hansen_year === 'number' && Number.isFinite(p.hansen_year) ? p.hansen_year : null;
  return (
    <Section title="Hansen loss">
      {share > 0 && year !== null ? (
        <Facts
          rows={[
            {
              // a share is always shown with its basis: the patch area
              label: 'Overlap',
              value: (
                <>
                  <span className="num">{formatPercent(share)}</span>
                  <span className="mx-1.5 text-ink-3">of</span>
                  <span className="num">{formatArea(p.area)}</span>
                </>
              ),
            },
            { label: 'Hansen year', value: <span className="num">{year}</span> },
          ]}
        />
      ) : (
        <p className="flex h-8 items-center text-[13.5px] leading-5 text-ink-2">No Hansen loss here</p>
      )}
    </Section>
  );
}

const num3 = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null);

/** Wording fixed in NIGHT/ai/ai_tier_status.md: a second, independent model's reading, never validation. */
export const AI_TOOLTIP =
  "A second, independent model (Google DeepMind's AlphaEarth Foundations), which never saw our NDVI rule. 'Strong' means the change is above what 99 % of the district's control pixels show (forest in 2018 by our NDVI rule, outside the baseline loss). The tier was fixed before people checked the map.";
export const ZAAMIN_NOTE =
  "No Zaamin site reaches 'strong': the Zaamin bar is set by control pixels north of the national park and the reserve that change a lot without loss. That does not mean the Zaamin sites are wrong.";

export function AiEvidenceSection({ p }: { p: PatchProps }) {
  const change = num3(p.ai_change);
  const drop = num3(p.dw_trees_drop);
  if (!p.ai_tier && change === null && drop === null) return null;
  const strong = p.ai_tier === 'high';
  return (
    <Section
      tour="ai-badge"
      title="AI evidence"
      aside={
        <Tooltip>
          <TooltipTrigger asChild>
            <button type="button" aria-label="What this means" className="grid size-5 place-items-center rounded-full text-ink-3 hover:text-ink">
              <Info className="size-3.5" />
            </button>
          </TooltipTrigger>
          <TooltipContent side="left" className="max-w-[300px]">
            {AI_TOOLTIP}
          </TooltipContent>
        </Tooltip>
      }
    >
      <div className="rounded-xl bg-sage/70 px-3 py-2.5">
        {p.ai_tier ? (
          <motion.p {...rise(0)} className="text-[13.5px] leading-5 text-ink">
            <span
              className={cn(
                'mr-2 inline-flex h-5 items-center rounded-full px-2 align-[1px] text-[12px] font-bold',
                strong ? 'bg-signal text-ink' : 'border border-ink/25 text-ink-2',
              )}
            >
              {strong ? 'Strong' : 'Weak'}
            </span>
            AI evidence: {strong ? 'strong' : 'weak'} change in satellite embeddings (AlphaEarth, 2018→2025):{' '}
            <span className="num font-semibold">{change !== null ? change.toFixed(3) : '—'}</span>
          </motion.p>
        ) : null}
        {drop !== null ? (
          <motion.p {...rise(1)} className="mt-1.5 text-[13.5px] leading-5 text-ink-2">
            Dynamic World tree probability: <span className="num font-semibold text-ink">{typographicMinus((-drop).toFixed(2))}</span> (summer
            2018→2025)
          </motion.p>
        ) : null}
      </div>
      <p className="mt-2 text-[12px] leading-[18px] text-ink-3">
        A second opinion from other models. It does not validate the site: only people&apos;s checks do.
      </p>
      {p.district === 'Zaamin' ? <p className="mt-1.5 text-[12px] leading-[18px] text-ink-3">{ZAAMIN_NOTE}</p> : null}
    </Section>
  );
}

/** Esri World Imagery Wayback at the site (view only; checked: #mapCenter=lon,lat,zoom opens the place). */
export const waybackUrl = (lon: number, lat: number) =>
  `https://livingatlas.arcgis.com/wayback/#mapCenter=${lon.toFixed(5)}%2C${lat.toFixed(5)}%2C17&mode=explore`;
/** Directions in Google Maps to the site centre (opens the app on a phone). */
export const navigateUrl = (lon: number, lat: number) =>
  `https://www.google.com/maps/dir/?api=1&destination=${lat.toFixed(6)},${lon.toFixed(6)}`;

const STEEP_DEG = 25; // the priority rule's "slope ≥ 25°"
const NEAR_WATER_M = 500; // the priority rule's "near water"

/** For inspectors: where the site is, what makes the visit hard or sensitive, and how to get there. */
export function GroundSection({ p, centre }: { p: PatchProps; centre: [number, number] | null }) {
  const chips: string[] = [];
  if (typeof p.slope_deg === 'number' && p.slope_deg >= STEEP_DEG) chips.push('Steep slope');
  if (typeof p.dist_water_m === 'number' && p.dist_water_m <= NEAR_WATER_M) chips.push('Near water');
  if (p.protected_area) chips.push('Inside a protected area');
  const rows: Fact[] = [
    { label: 'Slope', value: <span className="num">{withUnit(formatFixed(p.slope_deg, 1), '°')}</span> },
    { label: 'Elevation', value: <span className="num">{withUnit(formatInt(p.elev_m), ' m')}</span> },
    { label: 'Nearest road', value: <span className="num">{formatMeters(p.dist_road_m)}</span> },
    { label: 'Nearest water', value: <span className="num" title={WATER_NOTE}>{formatWater(p.dist_water_m)}</span> },
    { label: 'Protected area', value: <OneLine text={p.protected_area || 'Outside protected areas'} /> },
    { label: 'District', value: <OneLine text={p.district || '—'} /> },
    {
      label: 'Centre',
      value: centre ? <OneLine text={formatLatLon(centre[0], centre[1])} className="num" /> : '—',
    },
    // the task's own class, kept for reference; the UI speaks in cause groups
    { label: 'Task class (presumed_cause)', value: <OneLine text={String(p.presumed_cause ?? 'unknown')} className="num" /> },
  ];
  const copy = async () => {
    if (!centre) return;
    const text = coordsForCopy(centre[0], centre[1]);
    if (await copyText(text)) toast.success('Coordinates copied', { description: text });
    else toast.error("Couldn't copy the coordinates", { description: text });
  };
  const link =
    'flex h-9 min-w-0 items-center gap-2 rounded-xl border border-ink/15 bg-paper px-3 text-[13.5px] font-semibold text-ink transition-colors duration-(--duration-hover) hover:border-ink/25 hover:bg-sage [&_svg]:size-4 [&_svg]:shrink-0';
  return (
    <Section title="On the ground" tour="ground">
      {chips.length ? (
        <ul aria-label="Risks for the visit" className="mb-2.5 flex flex-wrap gap-1.5">
          {chips.map((c, i) => (
            <motion.li key={c} {...rise(i)} className="flex h-7 items-center gap-1.5 rounded-full bg-[#f6dccb] px-2.5 text-[12px] font-semibold text-[#7a2e0b]">
              <TriangleAlert className="size-3.5" aria-hidden />
              {c}
            </motion.li>
          ))}
        </ul>
      ) : null}
      <Facts rows={rows} />
      {centre ? (
        <div className="mt-3 grid grid-cols-2 gap-2">
          <a href={waybackUrl(centre[0], centre[1])} target="_blank" rel="noopener noreferrer" className={cn(link, 'col-span-2')}>
            <History aria-hidden />
            <span className="line min-w-0 flex-1">High-resolution history</span>
            <span className="shrink-0 text-[12px] font-medium text-ink-3">Esri Wayback</span>
          </a>
          <a href={navigateUrl(centre[0], centre[1])} target="_blank" rel="noopener noreferrer" className={link}>
            <Navigation aria-hidden />
            <span className="line">Navigate</span>
          </a>
          <button type="button" onClick={() => void copy()} className={link}>
            <Copy aria-hidden />
            <span className="line">Copy coordinates</span>
          </button>
        </div>
      ) : null}
    </Section>
  );
}
