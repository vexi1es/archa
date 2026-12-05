// Content sections of the patch card (brief §3.2 items 2, 3, 6, 7).
// All of them read PatchProps, which the list already has; only the checklist waits for the detail.
import type { ReactNode } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { Check, CircleHelp, Flag, X } from 'lucide-react';
import type { ChecklistItem, Level, PatchDetail, PatchProps } from '@/api/types';
import { Facts, PriorityGlyph, Section, type Fact } from '@/components/card/parts';
import { CONF_LABEL, flagText, formatScore, splitReasons, typographicMinus } from '@/components/card/text';
import { OneLine } from '@/components/OneLine';
import { EmptyState, ErrorState, LoadingState } from '@/components/States';
import { BRAND, CAUSES, CONSTRUCTION, PRIORITY } from '@/lib/colors';
import { formatArea, formatFixed, formatInt, formatLatLon, formatMeters, formatPercent } from '@/lib/format';
import { cn } from '@/lib/utils';

export type DetailQuery = Pick<UseQueryResult<PatchDetail>, 'data' | 'isPending' | 'isError' | 'error' | 'refetch'>;

/** Loading, error with Retry, or the content, for the parts that need GET /api/patches/{id}. */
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
  return <>{children(q.data)}</>;
}

const LEVELS: readonly Level[] = ['High', 'Medium', 'Low'];
const levelOf = (v: unknown): Level | null =>
  LEVELS.find((l) => l.toLowerCase() === String(v ?? '').toLowerCase()) ?? null;

export function PrioritySection({ p }: { p: PatchProps }) {
  const level = levelOf(p.priority_level);
  const reasons = splitReasons(p.priority_reasons);
  return (
    <Section title="Priority">
      <div className="flex items-center gap-2.5">
        {level ? <PriorityGlyph bars={PRIORITY[level].bars} className="text-signal" /> : null}
        <span className="text-[13.5px] leading-5 font-semibold text-ivory">
          {level ? `${level} priority` : 'Priority not set'}
        </span>
        <span className="ml-auto shrink-0 text-[12.5px] leading-5 text-satellite">
          Score <span className="num text-ivory">{formatScore(p.priority_score)}</span>
        </span>
      </div>
      {reasons.length ? (
        <ul aria-label="Priority reasons" className="mt-1.5 flex flex-col gap-0.5 pl-6">
          {reasons.map((r, i) => (
            <li key={i} className="flex items-baseline gap-3 text-[13px] leading-5">
              <OneLine text={r.label} className="min-w-0 flex-1 text-ivory" />
              {r.points ? <span className="num shrink-0 text-satellite">{r.points}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </Section>
  );
}

export function CauseSection({ p, flags, detail }: { p: PatchProps; flags: string[]; detail: DetailQuery }) {
  const cause = p.presumed_cause in CAUSES ? CAUSES[p.presumed_cause] : null;
  const Icon = cause?.icon ?? CircleHelp;
  const ConstructionIcon = CONSTRUCTION.icon;
  const conf = p.cause_conf in CONF_LABEL ? CONF_LABEL[p.cause_conf] : null;

  return (
    <Section title="Presumed cause">
      <div className="flex items-center gap-3">
        {/* colour swatch of the cause (as on the map) carrying its icon */}
        <span
          aria-hidden
          className="grid size-8 shrink-0 place-items-center rounded-lg"
          style={{ backgroundColor: cause?.color ?? BRAND.satellite }}
        >
          <Icon className="size-[18px] text-obsidian" strokeWidth={2.2} />
        </span>
        <div className="min-w-0 flex-1">
          <OneLine
            as="p"
            text={cause?.label ?? String(p.presumed_cause ?? 'Unknown cause')}
            className="text-[13.5px] leading-5 font-semibold text-ivory"
          />
          {p.cause_detail === 'construction' ? (
            <p className="flex items-center gap-1.5 text-[12.5px] leading-5 text-ivory">
              <ConstructionIcon className="size-3.5 shrink-0" aria-hidden />
              <span className="line">{CONSTRUCTION.label}</span>
            </p>
          ) : null}
        </div>
        {conf ? <span className="shrink-0 text-[12.5px] leading-5 text-satellite">{conf}</span> : null}
      </div>

      <h4 className="mt-4 mb-1 text-[12.5px] leading-5 font-semibold text-satellite">Conditions checked</h4>
      <WithDetail q={detail} what="checks" rows={4}>
        {(d) => <Checklist items={Array.isArray(d.checklist) ? d.checklist : []} />}
      </WithDetail>

      {flags.length ? (
        <ul aria-label="Suggested field checks" className="mt-3 flex flex-col gap-1">
          {flags.map((f, i) => (
            <li key={i} className="flex items-center gap-2 text-[13px] leading-5 text-ivory">
              <Flag className="size-3.5 shrink-0" aria-hidden />
              <OneLine text={flagText(f)} className="min-w-0 flex-1" />
            </li>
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
    <ul className="flex flex-col">
      {items.map((c, i) => (
        <li key={i} className="flex h-7 items-center gap-2.5 text-[13px]">
          {c.passed ? (
            <Check className="size-3.5 shrink-0 text-signal" strokeWidth={3} aria-hidden />
          ) : (
            <X className="size-3.5 shrink-0 text-satellite" strokeWidth={2.5} aria-hidden />
          )}
          <span className="sr-only">{c.passed ? 'Met:' : 'Not met:'}</span>
          <OneLine
            text={typographicMinus(String(c.rule ?? ''))}
            className={cn('min-w-0 flex-1', c.passed ? 'text-ivory' : 'text-satellite')}
          />
          <span className={cn('num shrink-0 text-[12.5px]', c.passed ? 'text-ivory' : 'text-satellite')}>
            {typographicMinus(String(c.value ?? '—'))}
          </span>
        </li>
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
                  <span className="text-satellite"> of </span>
                  <span className="num">{formatArea(p.area)}</span>
                </>
              ),
            },
            { label: 'Hansen year', value: <span className="num">{year}</span> },
          ]}
        />
      ) : (
        <p className="text-[13px] leading-5 text-ivory">No Hansen loss here</p>
      )}
    </Section>
  );
}
