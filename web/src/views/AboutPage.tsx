// About / method screen: what the map shows, the method in three pictures and in six steps (v3), what it catches
// and what it misses, the AI components said plainly, limitations, data and licences, and the build stamp.
// No team block (decision D-7). Header as on the map (SPEC §2.3): breadcrumb, one H1, subline, 96 px art.
// Numbers come from the server (GET /api/meta, /api/headline, /api/ai_evidence, /api/validation) and are formatted
// here from their values (lib/format: 93.21 ha, 73%), never from the server's rounded text; every cause is presumed.
// The precision sentence follows the labels: before people label the points inside the map, Archa claims no
// precision; once their labels are in, it names how many points the precision rests on (DECISIONS §10).
import type { ReactNode } from 'react';
import { motion } from 'motion/react';
import { useMeta, useValidation } from '@/api/client';
import type { Meta, Metric } from '@/api/types';
import { OSM_BOUNDARIES, serverCredits } from '@/components/about/credits';
import { Story } from '@/components/about/Story';
import { SCENE, Sketch, type SketchName } from '@/components/sketch';
import { ErrorState, LoadingState } from '@/components/States';
import { Skeleton } from '@/components/ui/skeleton';
import { FadeIn, FinePrint, PageSection, PageShell, PRINT_SHOW, REVEAL, Reveal } from '@/components/validation/PageShell';
import {
  docHref,
  useAiEvidence,
  useHeadline,
  usePeople,
  type AiEvidence,
  type Headline,
  type People,
  type ValidationFull,
} from '@/components/validation/pagesApi';
import { formatArea, formatDate, formatInt, formatPercent } from '@/lib/format';
import { cn } from '@/lib/utils';

const LINK =
  'font-semibold text-ink underline decoration-satellite underline-offset-4 outline-none transition-colors duration-(--duration-hover) hover:decoration-forest focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring';
const PANEL = 'rounded-3xl bg-sage';
const BONE = 'bg-ink/[0.06]';

type Thresholds = { forest_ndvi?: number; loss_dndvi?: number; level?: string };

function Num({ children }: { children: ReactNode }) {
  return <span className="tabular-nums">{children}</span>;
}

/** Ranges like "July–August" never break at their dash. */
function Keep({ children }: { children: ReactNode }) {
  return <span className="whitespace-nowrap">{children}</span>;
}

const text = (x: unknown): string => (typeof x === 'string' ? x.trim() : '');
const isYear = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x);
const okNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
/** A headline number by its value (the server's text is rounded to one decimal: "93.2 ha"); null when pending. */
const hv = (h: Headline | undefined, key: string): number | null => {
  const v = h?.[key]?.value;
  return okNum(v) ? v : null;
};
/** Whole percent, no space: 0.7314 → "73%" (DECISIONS §1). */
const pct0 = (x: number) => formatPercent(x, 0);

/** "5 Dec" from the server → "5 Dec 2026" (dates with the year, DECISIONS §1). */
function withYear(day: string): string {
  return /^\d{1,2} [A-Z][a-z]{2}$/.test(day.trim()) ? `${day.trim()} ${new Date().getFullYear()}` : day;
}

/**
 * The server rule also states the server's own order ("Flagged patches last; then priority points (…), then area").
 * The list is sorted by area, largest first, so only the points are shown, as in the list's tooltip (DECISIONS §3).
 */
function priorityPoints(rule: string): string {
  const points = rule.match(/\(([^()]*\+\d[^()]*)\)/);
  // "slope ≥ 25° +1" never breaks inside a condition: no line break before "+1" or after "≥"
  const keep = (s: string) => s.replace(/ (\+\d)/g, ' $1').replace(/([≥≤]) /g, '$1 ');
  return points ? `points for ${keep(points[1])}` : rule;
}

/**
 * How many points labelled by people the map's precision rests on; null before people's labels exist inside the
 * map (state A). Same rule as the Validation screen: person labels behind the v3 precision, or the people's state.
 */
function peopleBehindPrecision(v: ValidationFull | undefined, p: People | undefined): { n: number | null } | null {
  const rows = v && Array.isArray(v.loss) ? v.loss : [];
  const prec = (rows.find((r) => r.version === 'v3') ?? rows.find((r) => r.version === 'improved'))?.precision as
    | (Metric & { labels?: { person?: number } })
    | undefined;
  const person = prec?.labels?.person ?? 0;
  if (person > 0) return { n: person };
  if (p?.state !== 'human') return null;
  const scored = v?.label_source?.person;
  return { n: okNum(scored) && scored > 0 ? scored : null };
}

function studyYears(m: Meta | undefined): { base: number; last: number } {
  const base = m && isYear(m.years?.base) ? m.years.base : 2018;
  const loss = m && Array.isArray(m.years?.loss) ? m.years.loss.filter(isYear) : [];
  return { base, last: loss.length ? Math.max(...loss) : 2025 };
}

function sensorLabel(m: Meta | undefined): string {
  const name = text(m?.sensor?.name) || 'Sentinel-2';
  const level = text(m?.sensor?.level) || 'L1C';
  return name.includes(level) ? name : `${name} ${level}`;
}

export default function AboutPage() {
  const meta = useMeta();
  const head = useHeadline();
  const ai = useAiEvidence();
  const validation = useValidation();
  const people = usePeople();
  const m = meta.data && typeof meta.data === 'object' ? meta.data : undefined;
  const loading = !m && (meta.isPending || meta.isFetching);
  const failed = !m && meta.isError && !meta.isFetching;
  const { base, last } = studyYears(m);
  const h = head.data;
  const sites = hv(h, 'patches');
  const lossHa = hv(h, 'loss_ha');
  const v = validation.data && typeof validation.data === 'object' ? (validation.data as ValidationFull) : undefined;
  const labelled = peopleBehindPrecision(v, people.data);

  return (
    <PageShell
      crumb="About"
      title="A map of candidate tree-cover loss"
      lead={
        <p>
          In Bostanlyk and Zaamin districts, Uzbekistan, from summer <Num>{base}</Num> to summer <Num>{last}</Num>
          {sites !== null && lossHa !== null ? (
            <>
              : <Num>{formatInt(sites)}</Num> sites, <Num>{formatArea(lossHa)}</Num>. Field check needed.
            </>
          ) : (
            '.'
          )}
        </p>
      }
      aside={<Sketch name="map" size={96} className="size-24" />}
      finePrint={<BuildStamp meta={m} loading={loading} />}
    >
      <PageSection title="What the map shows">
        <div className="grid items-center gap-8 lg:@4xl:grid-cols-[minmax(0,1fr)_auto] lg:@4xl:gap-12">
          <MapShows />
          <img
            src={SCENE.problem}
            width={780}
            height={700}
            alt=""
            decoding="async"
            draggable={false}
            className="mx-auto h-auto w-full max-w-[340px] select-none 2xl:max-w-[400px]"
          />
        </div>
      </PageSection>

      <PageSection title="Before, after, and the site to check">
        <Story base={base} last={last} />
        <Reveal className="mt-12 rounded-3xl bg-signal px-6 py-5 sm:px-8 sm:py-6">
          <p className="max-w-[60ch] text-title font-extrabold text-balance text-ink">
            Every site is presumed from satellite pictures. Field check needed.
          </p>
        </Reveal>
      </PageSection>

      <PageSection title="The method in six steps">
        <div className="grid gap-5 lg:@4xl:grid-cols-[minmax(0,8fr)_minmax(0,4fr)] 2xl:gap-6">
          <MethodSteps meta={m} loading={loading} h={h} />
          <SeasonalPolicy />
        </div>
      </PageSection>

      <PageSection title="What it catches and what it misses">
        <CatchMiss h={h} />
      </PageSection>

      <PageSection title="Where AI is used">
        <AiParts ai={ai.data} />
      </PageSection>

      <PageSection title="What the map cannot see">
        <Limits labelled={labelled} />
      </PageSection>

      <PageSection title="Data and licences">
        {loading ? (
          <LoadingState rows={4} label="Loading data credits" />
        ) : failed ? (
          <ErrorState title="Couldn't load the data credits" error={meta.error} onRetry={() => void meta.refetch()} />
        ) : (
          <FadeIn>
            <DataSources meta={m} base={base} last={last} />
          </FadeIn>
        )}
      </PageSection>
    </PageShell>
  );
}

const SHOWS: { icon: SketchName; label: string }[] = [
  { icon: 'patch', label: 'How many hectares' },
  { icon: 'calendar', label: 'In which year' },
  { icon: 'presumed', label: 'The presumed cause' },
  { icon: 'field', label: 'Which sites to check, largest first' },
];

function MapShows() {
  return (
    <ul className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
      {SHOWS.map((s, i) => (
        <motion.li
          key={s.icon}
          initial={{ opacity: 0, y: 6 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ ...REVEAL, delay: 0.08 + i * 0.03 }}
          className={cn('flex min-w-0 items-center gap-4', PRINT_SHOW)}
        >
          <Sketch name={s.icon} size={64} className="size-16" />
          <span className="min-w-0 text-lead font-bold text-ink">{s.label}</span>
        </motion.li>
      ))}
    </ul>
  );
}

function MethodSteps({ meta, loading, h }: { meta: Meta | undefined; loading: boolean; h: Headline | undefined }) {
  const { base, last } = studyYears(meta);
  const crs = text(meta?.sensor?.area_crs) || 'EPSG:32642';
  const rule = text(meta?.priority_rule);
  const t = ((meta as (Meta & { thresholds?: Thresholds }) | undefined)?.thresholds ?? {}) as Thresholds;
  const forest = okNum(t.forest_ndvi) ? t.forest_ndvi : null;
  const drop = okNum(t.loss_dndvi) ? Math.abs(t.loss_dndvi) : null;
  const level = text(t.level) || text(meta?.sensor?.level) || 'L1C';
  const baselineHa = hv(h, 'funnel_baseline_ha');
  const v2Ha = hv(h, 'funnel_v2_ha');
  const baseline = baselineHa !== null ? formatArea(baselineHa) : null;
  const v2 = v2Ha !== null ? formatArea(v2Ha) : null;

  const steps: ReactNode[] = [
    <>
      Every {sensorLabel(meta)} scene from <Keep>1 July to 31 August</Keep>,{' '}
      <Keep>
        <Num>{base}</Num>–<Num>{last}</Num>
      </Keep>
      , masked for clouds (Cloud Score+), snow, water and terrain shadow, then a median composite per summer. Pixels with
      fewer than <Num>3</Num> clear views are "no data", not "no forest".
    </>,
    <>
      The task's baseline, kept as a layer and scored on the same points: summer greenness (NDVI) at least the forest
      threshold in{' '}
      <Num>{base}</Num> and a drop by <Num>{last}</Num>
      {forest !== null && drop !== null ? (
        <>
          {' '}
          {/* the brief gives no NDVI thresholds: these are ours, set before any label (README parameter table) */}
          (our thresholds on the L2A scale, <Num>0.45</Num> and <Num>0.15</Num>, set before any label and converted to{' '}
          {level}: <Num>{forest.toFixed(3)}</Num> and <Num>{drop.toFixed(3)}</Num>)
        </>
      ) : null}
      .{baseline ? (
        <>
          {' '}
          It flags <Num>{baseline}</Num>, mostly meadows and fields that browned in a dry summer.
        </>
      ) : null}
    </>,
    <>
      Woody land only: the pixel had trees in <Num>{base}</Num> by a strict prior (Hansen tree cover 2000, ESA WorldCover
      or Dynamic World trees), is not cropland and lies outside <Num>{base}</Num> settlements (Dynamic World built-up
      density within{' '}
      <Keep>
        <Num>100</Num> m
      </Keep>{' '}
      below <Num>0.15</Num>)
      {v2 ? (
        <>
          {' '}
          (<Num>{v2}</Num> left)
        </>
      ) : null}
      .
    </>,
    <>
      Bare for two summers: in both summer <Num>{last - 1}</Num> and summer <Num>{last}</Num> NDVI is below the forest
      threshold and has dropped by at least the baseline's <Num>0.15</Num> since <Num>{base}</Num>, with at least{' '}
      <Num>3</Num> clear views in <Num>{last - 1}</Num>; by <Num>{last}</Num> the drop is also at least <Num>25</Num>% of
      the <Num>{base}</Num> value. A drop seen only in <Num>{last}</Num> is not counted yet.
    </>,
    <>
      Sites of at least <Keep><Num>0.1</Num> ha</Keep>, areas in <Num>{crs}</Num>. Year: the summer with the largest drop
      after which NDVI stays down. Presumed cause by open rules on the burn index (NBR), brightness, NASA FIRMS fires,
      shape, the yearly trend and the distance to OpenStreetMap roads; each site lists the rules it passed.
      {rule ? (
        <span className="mt-2 block text-body text-ink-3">
          Order of the list: largest first. Priority label: {priorityPoints(rule)}.
        </span>
      ) : loading ? (
        <Skeleton className={cn('mt-2 block h-3.5 w-4/5', BONE)} />
      ) : null}
    </>,
    <>
      Checked against random points labelled blind by people and compared with Hansen GFC, by counting rules committed
      before any person's label: see{' '}
      <a href="#/validation" className={LINK}>
        Validation
      </a>{' '}
      and the{' '}
      <a href={docHref('accuracy_report')} target="_blank" rel="noreferrer" className={LINK}>
        accuracy report
      </a>
      .
    </>,
  ];

  return (
    <ol className={cn(PANEL, 'flex min-w-0 flex-col px-6 py-3 sm:px-8 sm:py-4')}>
      {steps.map((step, i) => (
        <li key={i} className="flex gap-4 border-b border-ink/10 py-4 last:border-b-0">
          <span
            aria-hidden
            className="num mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-forest text-caption font-semibold text-signal"
          >
            {i + 1}
          </span>
          <div className="min-w-0 text-lead text-ink">{step}</div>
        </li>
      ))}
    </ol>
  );
}

function CatchMiss({ h }: { h: Headline | undefined }) {
  const share = hv(h, 'cause_construction_share');
  const ha = hv(h, 'cause_construction_ha');
  const n = hv(h, 'cause_construction_patches');
  return (
    <div className="flex flex-col gap-5">
      {share !== null && ha !== null && n !== null ? (
        <Reveal className="rounded-3xl bg-forest px-6 py-6 sm:px-8">
          <p className="max-w-[62ch] text-title font-extrabold text-ivory">
            The organizers' brief names recreational construction as a threat to these forests.{' '}
            <span className="text-signal">
              <Num>{pct0(share)}</Num> of the mapped area
            </span>{' '}
            (<Num>{formatInt(n)}</Num> sites, <Num>{formatArea(ha)}</Num>) is presumed clearing for construction.
          </p>
        </Reveal>
      ) : null}
      <div className="grid gap-5 lg:@4xl:grid-cols-3">
        <div className={cn(PANEL, 'min-w-0 p-6 sm:p-7')}>
          <h3 className="text-title text-ink">Caught</h3>
          <p className="mt-3 text-body text-ink-2">
            Clearing at a ski resort, at a hydropower site and along a gondola line in Bostanlyk. We know them by their
            location only; no site visit was made.
          </p>
        </div>
        <div className={cn(PANEL, 'min-w-0 p-6 sm:p-7')}>
          <h3 className="text-title text-ink">Missed</h3>
          <p className="mt-3 text-body text-ink-2">
            Two wildfires reported in the news: Zaamin, 1 August <Num>2021</Num>, and the Chatkal reserve, July{' '}
            <Num>2023</Num> (located only to about <Num>12</Num> km). Burnt
            ground that greens again, or sparse juniper the global tree maps do not count, drops out of the two-summer
            rule.
          </p>
        </div>
        <div className={cn(PANEL, 'min-w-0 p-6 sm:p-7')}>
          <h3 className="text-title text-ink">Next step</h3>
          <p className="mt-3 text-body text-ink-2">
            A burn-scar layer, checked against these two fires before it is trusted.
          </p>
        </div>
      </div>
    </div>
  );
}

function AiParts({ ai }: { ai: AiEvidence | undefined }) {
  const tier = ai?.tier;
  const dw = ai?.dynamic_world;
  const when = ai?.committed?.ai_tier;
  const items: { id: string; icon: SketchName; title: ReactNode; body: ReactNode }[] = [
    {
      id: 'alphaearth',
      icon: 'globe',
      title: 'Second AI model (AlphaEarth)',
      body: (
        <>
          Google DeepMind's AlphaEarth never saw our greenness rule. It marks each site with strong or weak change
          {tier?.high && tier.all ? (
            <>
              : <Num>{formatInt(tier.high.patches)}</Num> of <Num>{formatInt(tier.all.n)}</Num> sites are strong
            </>
          ) : null}
          . The rule was fixed{when ? ` on ${withYear(when.day)} at ${when.time}` : ''}, before any label by people
          inside the map; it removes no site.
        </>
      ),
    },
    {
      id: 'dynamic-world',
      icon: 'satellite',
      title: (
        <>
          Dynamic World <Keep>cross-check</Keep>
        </>
      ),
      body: dw ? (
        <>
          Tree probability fell by at least <Num>{dw.threshold.toFixed(2)}</Num> in <Num>{formatInt(dw.drop.patches)}</Num>{' '}
          of <Num>{formatInt(dw.patches)}</Num> sites. Two models agreeing is not accuracy.
        </>
      ) : (
        'Tree probability before and after, per site. Two models agreeing is not accuracy.'
      ),
    },
    {
      id: 'ai-reviewer',
      icon: 'code',
      title: 'AI reviewer experiment',
      body: 'An AI labeller read satellite pictures of sample points, blind. Its labels are published and marked as AI; they are not validation.',
    },
  ];
  return (
    <div className="flex flex-col gap-5">
      <div className="grid gap-5 lg:@4xl:grid-cols-3">
        {items.map((it) => (
          <div key={it.id} className={cn(PANEL, 'flex min-w-0 flex-col gap-3 p-6 sm:p-7')}>
            <div className="flex min-w-0 items-center gap-3">
              <Sketch name={it.icon} size={48} className="size-12" />
              <h3 className="min-w-0 text-title text-ink">{it.title}</h3>
            </div>
            <p className="text-body text-ink-2">{it.body}</p>
          </div>
        ))}
      </div>
      <p className="text-body text-ink-2">
        AI tools also drafted most of the code; the decisions, the rules and the labels by people are the team's. Per
        component:{' '}
        <a href={docHref('ai_usage')} target="_blank" rel="noreferrer" className={LINK}>
          ai_usage.md
        </a>
        .
      </p>
    </div>
  );
}

/**
 * The precision line: before people's labels exist inside the map (state A) Archa claims no precision; once they
 * are in (state B), the line names the points the precision rests on and sends the reader to Validation.
 */
function PrecisionLimit({ labelled }: { labelled: { n: number | null } | null }) {
  if (!labelled) {
    return <>Accuracy comes from a sample of points; until people have labelled the points inside the map, Archa claims no precision.</>;
  }
  return (
    <>
      Precision rests on{' '}
      {labelled.n !== null ? (
        <>
          <Num>{formatInt(labelled.n)}</Num> points
        </>
      ) : (
        'points'
      )}{' '}
      labelled by people; see{' '}
      <a href="#/validation" className={LINK}>
        Validation
      </a>
      .
    </>
  );
}

function Limits({ labelled }: { labelled: { n: number | null } | null }) {
  const items: ReactNode[] = [
    'It needs trees in a global tree map in 2018, and those maps miss much of the sparse juniper the task is about: in Zaamin the map sees little.',
    'Regrown clearings, selective cutting under a green canopy, fires that left the canopy green, and anything first seen in summer 2025 are not mapped.',
    'Causes are presumed by rules; "construction" means a clearing close to an OpenStreetMap road. None was checked on the ground.',
    <PrecisionLimit key="precision" labelled={labelled} />,
    'The forest layers are the task-minimum NDVI mask, which includes meadows and fields: they are not a forest area.',
  ];
  return (
    <ul className={cn(PANEL, 'flex min-w-0 flex-col px-6 py-3 sm:px-8 sm:py-4')}>
      {items.map((t, i) => (
        <li key={i} className="border-b border-ink/10 py-4 text-lead text-ink last:border-b-0">
          {t}
        </li>
      ))}
    </ul>
  );
}

function SeasonalPolicy() {
  return (
    <div className={cn(PANEL, 'flex min-w-0 flex-col gap-5 self-start p-6 sm:p-8')}>
      <Sketch name="composite" size={64} className="size-16" />
      <p className="text-title font-extrabold text-ink">
        Only <Keep>July–August</Keep> scenes are used
      </p>
      <ul className="flex flex-col gap-3">
        {(
          [
            ['spectral', 'Trees are in leaf'],
            ['snow', 'Slopes are free of snow'],
            ['calendar', 'Phenology is comparable from year to year'],
          ] as const
        ).map(([icon, label]) => (
          <li key={label} className="flex min-w-0 items-center gap-3">
            <Sketch name={icon} size={48} className="size-12" />
            <span className="min-w-0 text-body font-semibold text-ink">{label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function DataSources({ meta, base, last }: { meta: Meta | undefined; base: number; last: number }) {
  const items = serverCredits(meta);
  const season = text(meta?.sensor?.window);
  const crs = text(meta?.sensor?.area_crs);
  return (
    <div className="grid gap-5 lg:@4xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:@4xl:gap-12 2xl:gap-16">
      <div className="flex min-w-0 flex-col gap-5 self-start">
        <div className={cn(PANEL, 'flex min-w-0 items-start gap-5 p-6 sm:p-8')}>
          <Sketch name="satellite" size={64} className="size-16" />
          <div className="min-w-0">
            <p className="text-title font-extrabold text-ink">{sensorLabel(meta)}</p>
            <p className="mt-2 text-body text-ink-2">
              <Keep>{season || 'Summer'}</Keep>,{' '}
              <Keep>
                <Num>{base}</Num>–<Num>{last}</Num>
              </Keep>
            </p>
            {crs ? (
              <p className="text-body text-ink-2">
                Areas in <Num>{crs}</Num>
              </p>
            ) : null}
          </div>
        </div>
        <p className="text-body text-ink-2">
          Our results are CC BY 4.0, OSM-derived fields ODbL, code MIT. Every file is on the{' '}
          <a href="#/data" className={LINK}>
            Data
          </a>{' '}
          screen; sources and terms in{' '}
          <a href={docHref('data_licences')} target="_blank" rel="noreferrer" className={LINK}>
            data_licences.md
          </a>
          .
        </p>
      </div>

      <ul className="min-w-0 border-t-2 border-ink">
        {[...items, OSM_BOUNDARIES].map((t, i) => (
          <li key={i} className="border-b border-ink/10 py-3 text-body text-ink last:border-b-0">
            {t}
          </li>
        ))}
      </ul>
    </div>
  );
}

function BuildStamp({ meta, loading }: { meta: Meta | undefined; loading: boolean }) {
  const commit = text(meta?.build?.commit);
  const shortCommit = /^[0-9a-f]{12,64}$/i.test(commit) ? commit.slice(0, 7) : commit;
  const built = text(meta?.build?.built_at);
  const version = text(meta?.method_version);

  if (loading) return <Skeleton className={cn('h-4 w-80 max-w-full', BONE)} />;
  if (!meta) return <FinePrint>Build stamp not available: the server metadata did not load.</FinePrint>;
  return (
    <FinePrint lead="Build">
      method <Num>{version || 'not reported'}</Num>
      {/* outside a git checkout the server reports the commit as "unknown": then say nothing about it */}
      {shortCommit && shortCommit !== 'unknown' ? (
        <>
          , commit{' '}
          <span className="num" title={commit !== shortCommit ? commit : undefined}>
            {shortCommit}
          </span>
        </>
      ) : null}
      , built <Num>{built ? formatDate(built) : 'date not reported'}</Num>.
    </FinePrint>
  );
}
