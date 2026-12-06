// Content sections of the site card (brief §3.2 items 2, 3, 6, 7), in the pitch-deck language (SPEC v2 §4 E,
// DECISIONS 06:55). All of them read PatchProps, which the list already has; only the checklist waits for the detail.
import { memo, type ReactNode } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { motion } from 'motion/react';
import { CircleCheck, CircleX, Copy, Info, Shield } from 'lucide-react';
import { toast } from 'sonner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { Cause, ChecklistItem, Level, PatchDetail, PatchProps } from '@/api/types';
import { Facts, Section, rise, type Fact } from '@/components/card/parts';
import { copyText, formatScore, plainRule, ruleMeaning, splitReasons, typographicMinus } from '@/components/card/text';
import { OneLine } from '@/components/OneLine';
import { Sketch, type SketchName } from '@/components/sketch';
import { EmptyState, ErrorState, LoadingState } from '@/components/States';
import { Skeleton } from '@/components/ui/skeleton';
import { CAUSES, causeLabel } from '@/lib/colors';
import { coordsForCopy, formatArea, formatInt, formatLatLon, formatMeters, formatPercent, formatWater, WATER_NOTE } from '@/lib/format';
import { DUR, EASE_OUT } from '@/lib/motion';
import { cn } from '@/lib/utils';

export type DetailQuery = Pick<UseQueryResult<PatchDetail>, 'data' | 'isPending' | 'isError' | 'error' | 'refetch'>;

/** SPEC §2.8 secondary button, small: outline pill on paper. For links and plain buttons inside the card. */
export const SECONDARY_SM =
  'inline-flex h-8 min-w-0 items-center justify-center gap-2 rounded-full border border-line-strong bg-surface px-3 text-small font-semibold text-ink transition-[background-color,color,transform] duration-(--duration-hover) ease-out hover:bg-surface-2 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0';

/** Loading, error with Retry, or the content (fading in), for the parts that need GET /api/patches/{id}. */
export function WithDetail({
  q,
  what,
  rows = 3,
  children,
}: {
  q: DetailQuery;
  /** "checks", "yearly values": used in the loading and error texts */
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
export const levelOf = (v: unknown): Level | null =>
  LEVELS.find((l) => l.toLowerCase() === String(v ?? '').toLowerCase()) ?? null;

/**
 * Memoised: the detail query settling (often mid-flight) does not re-render these rows. The level itself is the
 * badge in the card header; here the score and the reasons that add up to it.
 */
export const PrioritySection = memo(function PrioritySection({ p }: { p: PatchProps }) {
  const reasons = splitReasons(p.priority_reasons);
  return (
    <Section
      title="Priority"
      tour="priority"
      aside={
        <p className="flex items-baseline gap-1.5">
          <span className="text-caption text-ink-3">Score</span>
          <span className="num text-title leading-4 text-forest">{formatScore(p.priority_score)}</span>
        </p>
      }
    >
      {reasons.length ? (
        // the ready-made priority_reasons string, item by item; the points add up to the score
        <ul aria-label="Priority reasons" className="flex flex-col">
          {reasons.map((r, i) => (
            <motion.li
              key={i}
              {...rise(i)}
              className="flex h-8 min-w-0 items-center gap-3 border-t border-line text-small first:border-t-0"
            >
              <CutText text={r.label} className="min-w-0 flex-1 text-ink-2" />
              {r.points ? <span className="num shrink-0 text-ink">{r.points}</span> : null}
            </motion.li>
          ))}
        </ul>
      ) : null}
      <p className="line mt-2 text-caption text-ink-3">Priority is a rule-based label, not validated.</p>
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
  const loaded = detail.data && Array.isArray(detail.data.checklist) ? detail.data.checklist : null;
  const checks = hold ? null : loaded;
  const met = checks ? checks.filter((c) => c?.passed).length : 0;
  // Under the "Presumed cause" title the label does not repeat "(presumed)" (DECISIONS 06:55). The rule strength
  // is left out ("N of M met" below says it); the task's own class is a row in "On the ground" (team).
  const label = causeLabel(p).replace(/\s*\(presumed\)\s*$/i, '');

  return (
    <Section title="Presumed cause" tour="cause">
      <div className="flex min-w-0 items-center gap-3">
        <Sketch name={sketch} size={48} />
        <p className="min-w-0 flex-1 text-body font-semibold text-balance text-ink">{label}</p>
      </div>

      <div className="mt-4 mb-2 flex h-5 min-w-0 items-center gap-3">
        <h4 className="line min-w-0 flex-1 text-small font-semibold text-ink-2">Conditions checked</h4>
        {checks?.length ? (
          <span className="shrink-0 text-small text-ink-3">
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
    <div role="status" aria-label="Loading the checks" className="flex flex-col rounded-xl bg-surface-2/60 px-3">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex h-8 min-w-0 items-center gap-2.5 border-t border-line first:border-t-0">
          <Skeleton className="size-4 shrink-0 rounded-full bg-surface-3" style={{ animationDelay: `${i * 110}ms` }} />
          <Skeleton
            className="h-3 rounded-full bg-surface-3"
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
    <ul className="flex flex-col rounded-xl bg-surface-2/60 px-3">
      {items.map((c, i) => {
        const raw = typographicMinus(String(c.rule ?? '').replace(/<=/g, '≤').replace(/>=/g, '≥'));
        const plain = plainRule(String(c.rule ?? ''));
        return (
          <motion.li
            key={i}
            {...rise(i)}
            className="flex h-8 min-w-0 items-center gap-2.5 border-t border-line text-small first:border-t-0"
          >
            {c.passed ? (
              <CircleCheck className="size-4 shrink-0 text-forest" aria-hidden />
            ) : (
              <CircleX className="size-4 shrink-0 text-ink-3" aria-hidden />
            )}
            <span className="sr-only">{c.passed ? 'Met:' : 'Not met:'}</span>
            {/* the plain label in the row; the rule as experts read it on hover (copy.md E, DECISIONS 06:55) */}
            <span className="flex min-w-0 flex-1" title={plain ? raw : (ruleMeaning(String(c.rule ?? '')) ?? undefined)}>
              <OneLine text={plain ?? raw} className={cn('min-w-0 flex-1', c.passed ? 'text-ink' : 'text-ink-3')} />
            </span>
            <span className={cn('num shrink-0', c.passed ? 'text-ink' : 'text-ink-3')}>
              {typographicMinus(String(c.value ?? '—'))}
            </span>
          </motion.li>
        );
      })}
    </ul>
  );
}

const withUnit = (s: string, unit: string) => (s === '—' ? s : `${s}${unit}`);

/** "0 m" reads like missing data: a site touching a road says so (critic CR-33). */
function roadDistance(m: number | null | undefined): string {
  return typeof m === 'number' && Number.isFinite(m) && m < 10 ? 'On a road (< 10 m)' : formatMeters(m);
}

export function PlaceSection({ p, centre }: { p: PatchProps; centre: [number, number] | null }) {
  const rows: Fact[] = [
    {
      label: 'Centre',
      value: centre ? <OneLine text={formatLatLon(centre[0], centre[1])} className="num" /> : '—',
    },
    { label: 'District', value: <OneLine text={p.district || '—'} /> },
    { label: 'Protected area', value: <OneLine text={p.protected_area || 'Outside protected areas'} /> },
    { label: 'Elevation', value: <span className="num">{withUnit(formatInt(p.elev_m), ' m')}</span> },
    { label: 'Slope', value: <span className="num">{withUnit(formatInt(p.slope_deg), '°')}</span> },
    { label: 'Nearest road', value: <span className="num">{roadDistance(p.dist_road_m)}</span> },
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
              // a share is always shown with its basis: the site's area
              label: 'Also mapped as loss',
              value: (
                <>
                  <span className="num">{formatPercent(share)}</span>
                  <span className="mx-1.5 text-ink-3">of</span>
                  <span className="num">{formatArea(p.area)}</span>
                </>
              ),
            },
            { label: 'Year in Hansen', value: <span className="num">{year}</span> },
          ]}
        />
      ) : (
        <p className="flex h-8 items-center text-small text-ink-2">Hansen maps no loss here</p>
      )}
    </Section>
  );
}

const num3 = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null);

/** Wording fixed in NIGHT/ai/ai_tier_status.md (team): a second, independent model's reading, never validation. */
export const AI_TOOLTIP =
  "A second, independent AI model (Google DeepMind's AlphaEarth Foundations), which never saw our NDVI rule. 'Strong' means the change is above what 99% of the district's control pixels show (forest in 2018 by our NDVI rule, outside the baseline loss). The tier was fixed before people checked the map.";
export const ZAAMIN_NOTE =
  "No Zaamin site reaches 'strong': the Zaamin bar is set by control pixels north of the national park and the reserve that change a lot without loss. That does not make the Zaamin sites false alarms.";

/** "Strong" / "Weak" as the SPEC §2.8 badge: Strong in sage, never lime (lime means the selection and High). */
const TIER_BADGE = 'mr-2 inline-flex h-6 items-center rounded-full px-2.5 align-middle text-caption font-semibold';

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
            <button
              type="button"
              aria-label="What this means"
              className="-my-1 grid size-6 place-items-center rounded-full text-ink-3 transition-colors duration-(--duration-hover) hover:bg-surface-2 hover:text-ink"
            >
              <Info className="size-3.5" />
            </button>
          </TooltipTrigger>
          <TooltipContent side="left" className="max-w-[300px]">
            {AI_TOOLTIP}
          </TooltipContent>
        </Tooltip>
      }
    >
      {p.ai_tier ? (
        <motion.p {...rise(0)} className="text-small text-ink">
          <span className={cn(TIER_BADGE, strong ? 'bg-surface-2 text-ink' : 'border border-line-strong text-ink-2')}>
            {strong ? 'Strong' : 'Weak'}
          </span>
          A second AI model (AlphaEarth) sees {strong ? 'strong' : 'weak'} change here, 2018→2025:{' '}
          <span className="num font-semibold">{change !== null ? change.toFixed(3) : '—'}</span>
        </motion.p>
      ) : null}
      {drop !== null ? (
        // dw_trees_drop > 0: the tree probability fell; a probability is never shown with a minus sign (CR-13)
        <motion.p {...rise(1)} className="mt-2 text-small text-ink-2">
          Dynamic World tree probability {drop >= 0 ? 'fell' : 'rose'} by{' '}
          <span className="num font-semibold text-ink">{Math.abs(drop).toFixed(2)}</span> (summer 2018→2025)
        </motion.p>
      ) : null}
      <p className="mt-2 text-caption text-ink-3">A second opinion from other models, not a check. Only people&apos;s checks count.</p>
      {p.district === 'Zaamin' ? <p className="mt-1 text-caption text-ink-3">{ZAAMIN_NOTE}</p> : null}
    </Section>
  );
}

/** Esri World Imagery Wayback at the site (view only; checked: #mapCenter=lon,lat,zoom opens the place). */
export const waybackUrl = (lon: number, lat: number) =>
  `https://livingatlas.arcgis.com/wayback/#mapCenter=${lon.toFixed(5)}%2C${lat.toFixed(5)}%2C17&mode=explore`;
/** Directions in Google Maps to the site centre (opens the app on a phone). */
export const navigateUrl = (lon: number, lat: number) =>
  `https://www.google.com/maps/dir/?api=1&destination=${lat.toFixed(6)},${lon.toFixed(6)}`;

/**
 * For inspectors: where the site is and how to find it. The protected area is the first row (shield icon),
 * not a coloured chip; slope and water are plain values (no "risk" chips: BRIEF §8). Wayback, Google Earth and
 * directions live in the actions' "Open in…" menu (critic CR-23); copying the location stays here.
 */
export function GroundSection({ p, centre }: { p: PatchProps; centre: [number, number] | null }) {
  const rows: Fact[] = [
    {
      label: 'Protected area',
      icon: <Shield className={cn('size-4 shrink-0', p.protected_area ? 'text-forest' : 'text-ink-3')} aria-hidden />,
      value: <OneLine text={p.protected_area || 'Outside protected areas'} />,
    },
    { label: 'Slope', value: <span className="num">{withUnit(formatInt(p.slope_deg), '°')}</span> },
    { label: 'Elevation', value: <span className="num">{withUnit(formatInt(p.elev_m), ' m')}</span> },
    { label: 'Nearest road', value: <span className="num">{roadDistance(p.dist_road_m)}</span> },
    { label: 'Nearest water', value: <span className="num" title={WATER_NOTE}>{formatWater(p.dist_water_m)}</span> },
    { label: 'District', value: <OneLine text={p.district || '—'} /> },
    {
      label: 'Centre',
      value: centre ? <OneLine text={formatLatLon(centre[0], centre[1])} className="num" /> : '—',
    },
    // the task's own class, kept for reference (team); the UI speaks in cause groups. The raw field is in the title.
    {
      label: 'Task class',
      value: (
        <span title={`presumed_cause: ${String(p.presumed_cause ?? '—')}`}>
          {CAUSES[p.presumed_cause]?.label ?? String(p.presumed_cause ?? '—')}
        </span>
      ),
    },
  ];
  const copy = async () => {
    if (!centre) return;
    const text = coordsForCopy(centre[0], centre[1]);
    if (await copyText(text)) toast.success('Location copied', { description: text });
    else toast.error("Couldn't copy the location", { description: text });
  };
  return (
    <Section title="On the ground" tour="ground">
      <Facts rows={rows} />
      {centre ? (
        <button type="button" onClick={() => void copy()} className={cn(SECONDARY_SM, 'mt-3')}>
          <Copy aria-hidden />
          Copy location
        </button>
      ) : null}
    </Section>
  );
}
