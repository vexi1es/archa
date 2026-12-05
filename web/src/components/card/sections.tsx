// Content sections of the patch card (brief §3.2 items 2, 3, 6, 7), in the pitch-deck language.
// All of them read PatchProps, which the list already has; only the checklist waits for the detail.
import type { ReactNode } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { motion } from 'motion/react';
import { Check, Flag, X } from 'lucide-react';
import type { Cause, ChecklistItem, Level, PatchDetail, PatchProps } from '@/api/types';
import { Facts, PriorityBadge, Section, rise, type Fact } from '@/components/card/parts';
import {
  CAUSE_CAPTION,
  CONF_LABEL,
  flagText,
  formatScore,
  splitReasons,
  typographicMinus,
} from '@/components/card/text';
import { OneLine } from '@/components/OneLine';
import { Sketch, type SketchName } from '@/components/sketch';
import { EmptyState, ErrorState, LoadingState } from '@/components/States';
import { CAUSES, CONSTRUCTION } from '@/lib/colors';
import { formatArea, formatFixed, formatInt, formatLatLon, formatMeters, formatPercent } from '@/lib/format';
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

const LEVELS: readonly Level[] = ['High', 'Medium', 'Low'];
const levelOf = (v: unknown): Level | null =>
  LEVELS.find((l) => l.toLowerCase() === String(v ?? '').toLowerCase()) ?? null;

export function PrioritySection({ p }: { p: PatchProps }) {
  const level = levelOf(p.priority_level);
  const reasons = splitReasons(p.priority_reasons);
  return (
    <Section title="Priority">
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
              className="flex h-7 min-w-0 items-center gap-3 border-t border-ink/[0.07] text-[13px] leading-5"
            >
              <OneLine text={r.label} className="min-w-0 flex-1 text-ink-2" />
              {r.points ? <span className="num shrink-0 font-medium text-ink">{r.points}</span> : null}
            </motion.li>
          ))}
        </ul>
      ) : null}
    </Section>
  );
}

/** The deck's hand-drawn picture for each presumed cause. */
const CAUSE_SKETCH: Record<Cause, SketchName> = {
  logging: 'logging',
  fire: 'fire',
  natural_degradation: 'degradation',
};

export function CauseSection({ p, flags, detail }: { p: PatchProps; flags: string[]; detail: DetailQuery }) {
  const known = Object.hasOwn(CAUSES, String(p.presumed_cause));
  const cause = known ? CAUSES[p.presumed_cause] : null;
  const construction = p.cause_detail === 'construction';
  // clearing for construction has its own picture in the deck (a house by a new track)
  const sketch: SketchName = construction ? 'construction' : known ? CAUSE_SKETCH[p.presumed_cause] : 'presumed';
  const conf = Object.hasOwn(CONF_LABEL, String(p.cause_conf)) ? CONF_LABEL[p.cause_conf] : null;
  const checks = detail.data && Array.isArray(detail.data.checklist) ? detail.data.checklist : null;
  const met = checks ? checks.filter((c) => c?.passed).length : 0;

  return (
    <Section title="Presumed cause">
      <div className="flex min-w-0 items-center gap-3.5">
        <Sketch name={sketch} size={56} />
        <div className="min-w-0 flex-1">
          <OneLine
            as="p"
            text={cause?.label ?? String(p.presumed_cause ?? 'Unknown cause')}
            className="text-[16px] leading-6 font-extrabold text-ink"
          />
          {construction ? (
            <OneLine as="p" text={CONSTRUCTION.label} className="text-[13px] leading-5 font-semibold text-ink-2" />
          ) : null}
          {conf ? <p className="line text-[12.5px] leading-5 text-ink-3">{conf}</p> : null}
        </div>
      </div>
      <p className="caps line mt-3 text-[10.5px] tracking-[0.1em] text-forest" title={CAUSE_CAPTION}>
        {CAUSE_CAPTION}
      </p>

      <div className="mt-5 mb-2 flex h-5 min-w-0 items-center gap-3">
        <h4 className="line min-w-0 flex-1 text-[12.5px] font-bold text-ink-2">Conditions checked</h4>
        {checks?.length ? (
          <span className="shrink-0 text-[12px] text-ink-3">
            <span className="num">{met}</span> of <span className="num">{checks.length}</span> met
          </span>
        ) : null}
      </div>
      <WithDetail q={detail} what="checks" rows={4}>
        {(d) => <Checklist items={Array.isArray(d.checklist) ? d.checklist : []} />}
      </WithDetail>

      {flags.length ? (
        // a lime callout, as the deck marks what to look at on the ground
        <ul aria-label="Suggested field checks" className="mt-3 flex flex-col gap-1.5">
          {flags.map((f, i) => (
            <motion.li
              key={i}
              {...rise(i)}
              className="flex h-9 min-w-0 items-center gap-2.5 rounded-xl bg-signal/45 px-3 text-[13px] font-semibold text-lime-ink"
            >
              <Flag className="size-3.5 shrink-0" strokeWidth={2.4} aria-hidden />
              <OneLine text={flagText(f)} className="min-w-0 flex-1" />
            </motion.li>
          ))}
        </ul>
      ) : null}
    </Section>
  );
}

function Checklist({ items }: { items: ChecklistItem[] }) {
  if (!items.length) {
    return <EmptyState title="No checks recorded" reason="The run sent an empty checklist for this patch." />;
  }
  return (
    <ul className="flex flex-col rounded-xl bg-sage/70 px-3 py-0.5">
      {items.map((c, i) => (
        <motion.li
          key={i}
          {...rise(i)}
          className="flex h-8 min-w-0 items-center gap-2.5 border-t border-ink/[0.07] text-[13px] first:border-t-0"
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
          <OneLine
            text={typographicMinus(String(c.rule ?? ''))}
            className={cn('min-w-0 flex-1', c.passed ? 'text-ink' : 'text-ink-3')}
          />
          <span className={cn('num shrink-0 text-[12.5px]', c.passed ? 'text-ink' : 'text-ink-3')}>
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
    { label: 'Nearest water', value: <span className="num">{formatMeters(p.dist_water_m)}</span> },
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
        <p className="flex h-8 items-center text-[13px] leading-5 text-ink-2">No Hansen loss here</p>
      )}
    </Section>
  );
}
