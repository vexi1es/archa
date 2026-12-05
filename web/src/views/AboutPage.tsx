// About / method screen: what the map shows, the method in three pictures and in six steps (v3), what it catches
// and what it misses, the AI components said plainly, limitations, data and licences, the team and the build stamp.
// Numbers come from the server (GET /api/meta, /api/headline, /api/ai_evidence); every cause is presumed.
import type { ReactNode } from 'react';
import { motion } from 'motion/react';
import { useMeta } from '@/api/client';
import type { Meta } from '@/api/types';
import { OSM_BOUNDARIES, serverCredits } from '@/components/about/credits';
import { Story } from '@/components/about/Story';
import { SCENE, Sketch, type SketchName } from '@/components/sketch';
import { ErrorState, LoadingState } from '@/components/States';
import { Skeleton } from '@/components/ui/skeleton';
import { FadeIn, FinePrint, PageSection, PageShell, PRINT_SHOW, REVEAL, Reveal } from '@/components/validation/PageShell';
import { docHref, useAiEvidence, useHeadline, type AiEvidence, type Headline } from '@/components/validation/pagesApi';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';

const LINK =
  'font-semibold text-ink underline decoration-satellite underline-offset-4 outline-none transition-colors duration-(--duration-hover) hover:decoration-forest focus-visible:rounded-sm focus-visible:ring-3 focus-visible:ring-ring/50';
const PANEL = 'rounded-3xl bg-sage';
const BONE = 'bg-ink/[0.06]';

type Thresholds = { forest_ndvi?: number; loss_dndvi?: number; level?: string };

function Num({ children }: { children: ReactNode }) {
  return <span className="num">{children}</span>;
}

/** Ranges like "July–August" never break at their dash. */
function Keep({ children }: { children: ReactNode }) {
  return <span className="whitespace-nowrap">{children}</span>;
}

const text = (x: unknown): string => (typeof x === 'string' ? x.trim() : '');
const isYear = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x);
const okNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const hl = (h: Headline | undefined, key: string): string | null => h?.[key]?.text ?? null;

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
  const m = meta.data && typeof meta.data === 'object' ? meta.data : undefined;
  const loading = !m && (meta.isPending || meta.isFetching);
  const failed = !m && meta.isError && !meta.isFetching;
  const { base, last } = studyYears(m);
  const h = head.data;

  return (
    <PageShell
      title="A map of presumed tree-cover loss"
      lead={
        <p>
          In Bostanlyk and Zaamin districts, Uzbekistan, from summer <Num>{base}</Num> to summer <Num>{last}</Num>
          {hl(h, 'patches') && hl(h, 'loss_ha') ? (
            <>
              : <Num>{hl(h, 'patches')}</Num> sites, <Num>{hl(h, 'loss_ha')}</Num>, each one to check in the field.
            </>
          ) : (
            '.'
          )}
        </p>
      }
      headerExtra={<MapShows />}
      aside={
        <img
          src={SCENE.problem}
          width={780}
          height={700}
          alt=""
          decoding="async"
          draggable={false}
          className="h-auto w-[340px] select-none 2xl:w-[420px]"
        />
      }
      finePrint={<BuildStamp meta={m} loading={loading} />}
    >
      <PageSection title="Before, after, and the patch to check">
        <Story base={base} last={last} />
        <Reveal className="mt-14 rounded-3xl bg-signal px-7 py-6 sm:px-9 sm:py-7">
          <p className="max-w-[50ch] text-[20px] leading-snug font-extrabold tracking-[-0.01em] text-balance text-ink 2xl:text-[22px]">
            Every patch is presumed from satellite evidence and requires a field check.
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
        <Limits />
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

      <Team />
    </PageShell>
  );
}

const SHOWS: { icon: SketchName; label: string }[] = [
  { icon: 'patch', label: 'How many hectares' },
  { icon: 'calendar', label: 'In which year' },
  { icon: 'presumed', label: 'The presumed cause' },
  { icon: 'field', label: 'Which patches to check, largest first' },
];

function MapShows() {
  return (
    <ul className="mt-9 grid gap-x-6 gap-y-3 lg:grid-cols-2 2xl:mt-10">
      {SHOWS.map((s, i) => (
        <motion.li
          key={s.icon}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ ...REVEAL, delay: 0.12 + i * 0.05 }}
          className={cn('flex min-w-0 items-center gap-4', PRINT_SHOW)}
        >
          <Sketch name={s.icon} size={64} className="size-14 2xl:size-16" />
          <span className="min-w-0 text-[16px] leading-snug font-bold text-ink 2xl:text-[17px]">{s.label}</span>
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
  const baseline = hl(h, 'funnel_baseline_ha');
  const v2 = hl(h, 'funnel_v2_ha');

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
      The task's baseline, kept as a layer and scored on the same points: summer NDVI at least the forest threshold in{' '}
      <Num>{base}</Num> and a drop by <Num>{last}</Num>
      {forest !== null && drop !== null ? (
        <>
          {' '}
          (the task's <Num>0.45</Num> and <Num>0.15</Num>, converted to {level}: <Num>{forest.toFixed(3)}</Num> and{' '}
          <Num>{drop.toFixed(3)}</Num>)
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
      or Dynamic World trees), is not cropland and lies over <Num>100</Num> m from a <Num>{base}</Num> settlement
      {v2 ? (
        <>
          {' '}
          (<Num>{v2}</Num> left)
        </>
      ) : null}
      .
    </>,
    <>
      Held two summers: NDVI stays below the forest threshold in both summer <Num>{last - 1}</Num> and summer{' '}
      <Num>{last}</Num>, with a drop of at least <Num>25</Num>% of the <Num>{base}</Num> value. A drop seen only in{' '}
      <Num>{last}</Num> is not counted yet.
    </>,
    <>
      Patches of at least <Keep><Num>0.1</Num> ha</Keep>, areas in <Num>{crs}</Num>. Year: the summer with the largest drop
      after which NDVI stays down. Presumed cause by open rules on NBR, brightness, NASA FIRMS fires, shape, the yearly
      trend and the distance to OpenStreetMap roads; each patch lists the rules it passed.
      {rule ? (
        <span className="mt-1 block text-sm leading-relaxed text-ink-3 2xl:text-[15px]">Order of the list: {rule}</span>
      ) : loading ? (
        <Skeleton className={cn('mt-2 block h-3.5 w-4/5', BONE)} />
      ) : null}
    </>,
    <>
      Checked against random points labelled blind by people and compared with Hansen GFC, by rules written before the
      labels: see{' '}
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
        <li key={i} className="flex gap-5 border-b border-ink/10 py-4 last:border-b-0">
          <span
            aria-hidden
            className="num grid size-7 shrink-0 place-items-center rounded-full bg-forest text-[13px] font-semibold text-signal"
          >
            {i + 1}
          </span>
          <div className="min-w-0 text-[15px] leading-6 text-ink 2xl:text-base 2xl:leading-[26px]">{step}</div>
        </li>
      ))}
    </ol>
  );
}

function CatchMiss({ h }: { h: Headline | undefined }) {
  const share = hl(h, 'cause_construction_share');
  const ha = hl(h, 'cause_construction_ha');
  const n = hl(h, 'cause_construction_patches');
  return (
    <div className="flex flex-col gap-5">
      {share ? (
        <Reveal className="rounded-3xl bg-forest px-7 py-7 sm:px-9">
          <p className="max-w-[62ch] text-[20px] leading-snug font-extrabold tracking-[-0.01em] text-ivory 2xl:text-[22px]">
            The organizers' brief names recreational construction as a threat to these forests.{' '}
            <span className="text-signal">
              <Num>{share}</Num> of the mapped area
            </span>{' '}
            (<Num>{n}</Num> sites, <Num>{ha}</Num>) is presumed clearing for construction.
          </p>
        </Reveal>
      ) : null}
      <div className="grid gap-5 lg:@4xl:grid-cols-3">
        <div className={cn(PANEL, 'min-w-0 p-6 sm:p-7')}>
          <h3 className="text-[19px] leading-tight font-extrabold text-ink">Caught</h3>
          <p className="mt-3 text-[15px] leading-6 text-ink-2">
            Clearing at a ski resort, at a hydropower site and along a gondola line in Bostanlyk. We know them by their
            location only; no site visit was made.
          </p>
        </div>
        <div className={cn(PANEL, 'min-w-0 p-6 sm:p-7')}>
          <h3 className="text-[19px] leading-tight font-extrabold text-ink">Missed</h3>
          <p className="mt-3 text-[15px] leading-6 text-ink-2">
            Two documented wildfires: Zaamin, August <Num>2021</Num>, and the Chatkal reserve, July <Num>2023</Num>. Burnt
            ground that greens again, or sparse juniper the global tree maps do not count, drops out of the two-summer
            rule.
          </p>
        </div>
        <div className={cn(PANEL, 'min-w-0 p-6 sm:p-7')}>
          <h3 className="text-[19px] leading-tight font-extrabold text-ink">Next step</h3>
          <p className="mt-3 text-[15px] leading-6 text-ink-2">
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
  const items: { icon: SketchName; title: string; body: ReactNode }[] = [
    {
      icon: 'globe',
      title: 'AlphaEarth evidence tier',
      body: (
        <>
          A second model (Google DeepMind's AlphaEarth embeddings) that never saw our NDVI rule marks each site with strong
          or weak change
          {tier?.high && tier.all ? (
            <>
              : <Num>{tier.high.patches}</Num> of <Num>{tier.all.n}</Num> sites are strong
            </>
          ) : null}
          . The rule was fixed{when ? ` on ${when.day} at ${when.time}` : ''}, before people's labels; it removes no site.
        </>
      ),
    },
    {
      icon: 'satellite',
      title: 'Dynamic World cross-check',
      body: dw ? (
        <>
          Tree probability fell by at least <Num>{dw.threshold.toFixed(2)}</Num> in <Num>{dw.drop.patches}</Num> of{' '}
          <Num>{dw.patches}</Num> sites. Two models agreeing is not accuracy.
        </>
      ) : (
        'Tree probability before and after, per site. Two models agreeing is not accuracy.'
      ),
    },
    {
      icon: 'code',
      title: 'AI reviewer experiment',
      body: 'An AI labeller read image chips of sample points, blind. Its labels are published and marked as AI; they are not validation.',
    },
  ];
  return (
    <div className="flex flex-col gap-5">
      <div className="grid gap-5 lg:@4xl:grid-cols-3">
        {items.map((it) => (
          <div key={it.title} className={cn(PANEL, 'flex min-w-0 flex-col gap-3 p-6 sm:p-7')}>
            <div className="flex min-w-0 items-center gap-3.5">
              <Sketch name={it.icon} size={56} className="size-12" />
              <h3 className="min-w-0 text-[18px] leading-tight font-extrabold text-ink">{it.title}</h3>
            </div>
            <p className="text-[15px] leading-6 text-ink-2">{it.body}</p>
          </div>
        ))}
      </div>
      <p className="text-[15px] leading-relaxed text-ink-2">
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

const LIMITS: string[] = [
  'It needs trees in a global tree map in 2018, and those maps miss much of the sparse juniper the task is about: in Zaamin the map sees little.',
  'Regrown clearings, selective cutting under a green canopy, fires that left the canopy green, and anything first seen in summer 2025 are not mapped.',
  'Causes are presumed by rules; "construction" means a clearing close to an OpenStreetMap road. None was checked on the ground.',
  'Accuracy comes from a sample of points; until people have labelled the points inside the map, Archa claims no precision.',
  'The forest layers are the task-minimum NDVI mask, which includes meadows and fields: they are not a forest area.',
];

function Limits() {
  return (
    <ul className={cn(PANEL, 'flex min-w-0 flex-col px-6 py-3 sm:px-8 sm:py-4')}>
      {LIMITS.map((t, i) => (
        <li key={i} className="border-b border-ink/10 py-4 text-[15px] leading-6 text-ink last:border-b-0 2xl:text-base">
          {t}
        </li>
      ))}
    </ul>
  );
}

function SeasonalPolicy() {
  return (
    <div className={cn(PANEL, 'flex min-w-0 flex-col gap-6 self-start p-6 sm:p-8')}>
      <Sketch name="composite" size={96} className="size-20 2xl:size-24" />
      <p className="text-[22px] leading-tight font-extrabold tracking-[-0.01em] text-ink 2xl:text-[24px]">
        Only <Keep>July–August</Keep> scenes are used
      </p>
      <ul className="flex flex-col gap-3.5">
        {(
          [
            ['spectral', 'Trees are in leaf'],
            ['snow', 'Slopes are free of snow'],
            ['calendar', 'Phenology is comparable from year to year'],
          ] as const
        ).map(([icon, label]) => (
          <li key={label} className="flex min-w-0 items-center gap-3.5">
            <Sketch name={icon} size={40} className="size-10" />
            <span className="min-w-0 text-[15px] leading-snug font-semibold text-ink 2xl:text-base">{label}</span>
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
          <Sketch name="satellite" size={96} className="size-20 2xl:size-24" />
          <div className="min-w-0">
            <p className="text-[22px] leading-tight font-extrabold tracking-[-0.01em] text-ink 2xl:text-[24px]">
              {sensorLabel(meta)}
            </p>
            <p className="mt-2 text-[15px] leading-relaxed text-ink-2 2xl:text-base">
              <Keep>{season || 'Summer'}</Keep>,{' '}
              <Keep>
                <Num>{base}</Num>–<Num>{last}</Num>
              </Keep>
            </p>
            {crs ? (
              <p className="text-[15px] leading-relaxed text-ink-2 2xl:text-base">
                Areas in <Num>{crs}</Num>
              </p>
            ) : null}
          </div>
        </div>
        <p className="text-[15px] leading-relaxed text-ink-2">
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
          <li key={i} className="border-b border-ink/10 py-3 text-[15px] leading-relaxed text-ink last:border-b-0 2xl:text-base">
            {t}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Team() {
  return (
    <Reveal>
      <section
        aria-labelledby="about-team"
        className="grid min-w-0 overflow-hidden rounded-3xl bg-forest lg:@4xl:grid-cols-[minmax(0,1fr)_minmax(0,380px)]"
      >
        <div className="flex min-w-0 flex-col justify-center px-7 py-10 sm:px-10 lg:py-12 2xl:px-14">
          <h2
            id="about-team"
            className="text-[34px] leading-[1.05] font-extrabold tracking-[-0.03em] text-ivory sm:text-[40px] 2xl:text-[46px]"
          >
            Team Archa
          </h2>
          <p className="mt-4 max-w-[44ch] text-[17px] leading-relaxed text-balance text-ivory/80 2xl:text-lg">
            <Keep>
              Uzspace Hackathon <Num>2026</Num>,
            </Keep>{' '}
            <Keep>
              Challenge <Num>4</Num>:
            </Keep>{' '}
            Deforestation Detection.
          </p>
        </div>
        <img
          src={SCENE.team}
          width={920}
          height={1080}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          className="h-64 w-full object-cover object-[50%_35%] select-none sm:h-80 lg:@4xl:h-full lg:@4xl:max-h-[380px]"
        />
      </section>
    </Reveal>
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
      method <Num>{version || 'not reported'}</Num>, commit{' '}
      <span className="num" title={commit && commit !== shortCommit ? commit : undefined}>
        {shortCommit || 'not reported'}
      </span>
      , built <Num>{built ? formatDate(built) : 'date not reported'}</Num>.
    </FinePrint>
  );
}
