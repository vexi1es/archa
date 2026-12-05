// About / Method screen (brief §3.5), as the pitch deck come to life: what the map shows, the method in three
// pictures (deck slide 04) and then step by step, the seasonal policy, data and licences, the team, and the build
// stamp as fine print. Wording stays with the facts of the brief: every patch is presumed and requires a field
// check. Server-driven parts (sensor, years, priority rule, credits, build stamp) come from GET /api/meta.
import type { ReactNode } from 'react';
import { motion } from 'motion/react';
import { useMeta } from '@/api/client';
import type { Meta } from '@/api/types';
import { OSM_BOUNDARIES, serverCredits } from '@/components/about/credits';
import { Story } from '@/components/about/Story';
import { SCENE, Sketch, type SketchName } from '@/components/sketch';
import { ErrorState, LoadingState } from '@/components/States';
import { Skeleton } from '@/components/ui/skeleton';
import {
  FadeIn,
  FinePrint,
  Kicker,
  PageSection,
  PageShell,
  PRINT_SHOW,
  REVEAL,
  Reveal,
} from '@/components/validation/PageShell';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';

const LINK =
  'font-semibold text-ink underline decoration-satellite underline-offset-4 outline-none transition-colors duration-(--duration-hover) hover:decoration-forest focus-visible:rounded-sm focus-visible:ring-3 focus-visible:ring-ring/50';
const PANEL = 'rounded-3xl bg-sage';
const BONE = 'bg-ink/[0.06]';

function Num({ children }: { children: ReactNode }) {
  return <span className="num">{children}</span>;
}

/** Ranges like "July–August" never break at their dash. */
function Keep({ children }: { children: ReactNode }) {
  return <span className="whitespace-nowrap">{children}</span>;
}

const text = (x: unknown): string => (typeof x === 'string' ? x.trim() : '');
const isYear = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x);

/** First and last summer of the study, from meta when it has them (2018 and 2025 in the brief). */
function studyYears(m: Meta | undefined): { base: number; last: number } {
  const base = m && isYear(m.years?.base) ? m.years.base : 2018;
  const loss = m && Array.isArray(m.years?.loss) ? m.years.loss.filter(isYear) : [];
  return { base, last: loss.length ? Math.max(...loss) : 2025 };
}

/** "Sentinel-2 L1C" from meta.sensor, else the brief's sensor. */
function sensorLabel(m: Meta | undefined): string {
  const name = text(m?.sensor?.name) || 'Sentinel-2';
  const level = text(m?.sensor?.level) || 'L1C';
  return name.includes(level) ? name : `${name} ${level}`;
}

export default function AboutPage() {
  const meta = useMeta();
  const m = meta.data && typeof meta.data === 'object' ? meta.data : undefined;
  const loading = !m && (meta.isPending || meta.isFetching);
  const failed = !m && meta.isError && !meta.isFetching;
  const { base, last } = studyYears(m);

  return (
    <PageShell
      kicker="About Archa"
      title="A map of presumed forest loss"
      lead={
        <p>
          In Bostanlyk and Zaamin districts, Uzbekistan, from summer <Num>{base}</Num> to summer <Num>{last}</Num>.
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
      <PageSection index={1} kicker="How it works" title="Before, after, and the patch to check">
        <Story base={base} last={last} />
        <Reveal className="mt-14 rounded-3xl bg-signal px-7 py-6 sm:px-9 sm:py-7">
          <p className="caps text-ink">Field check needed</p>
          <p className="mt-2 max-w-[50ch] text-[20px] leading-snug font-extrabold tracking-[-0.01em] text-balance text-ink 2xl:text-[22px]">
            Every patch is presumed from satellite evidence and requires a field check.
          </p>
        </Reveal>
      </PageSection>

      <PageSection index={2} kicker="Method" title="The method, step by step">
        <div className="grid gap-5 lg:@4xl:grid-cols-[minmax(0,8fr)_minmax(0,4fr)] 2xl:gap-6">
          <MethodSteps meta={m} loading={loading} />
          <SeasonalPolicy />
        </div>
      </PageSection>

      <PageSection index={3} kicker="Data" title="Data and licences">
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

/** The lead's four answers ("how many hectares, in which year, the presumed cause, and which patches to check
 *  first in the field"), each with its deck sketch. */
const SHOWS: { icon: SketchName; label: string }[] = [
  { icon: 'patch', label: 'How many hectares' },
  { icon: 'calendar', label: 'In which year' },
  { icon: 'presumed', label: 'The presumed cause' },
  { icon: 'field', label: 'Which patches to check first in the field' },
];

function MapShows() {
  return (
    <div className="mt-9 2xl:mt-10">
      <p className="caps text-forest">What the map shows</p>
      <ul className="mt-4 grid gap-x-6 gap-y-3 lg:grid-cols-2">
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
    </div>
  );
}

function MethodSteps({ meta, loading }: { meta: Meta | undefined; loading: boolean }) {
  const { base, last } = studyYears(meta);
  const crs = text(meta?.sensor?.area_crs) || 'EPSG:32642';
  const rule = text(meta?.priority_rule);

  const steps: ReactNode[] = [
    <>
      {sensorLabel(meta)} summer composites: <Keep>July–August</Keep> of each year,{' '}
      <Keep>
        <Num>{base}</Num>–<Num>{last}</Num>
      </Keep>
      .
    </>,
    <>
      A forest mask for <Num>{base}</Num> is the baseline.
    </>,
    <>Change between summers: ΔNDVI, plus NBR as fire evidence and NDBI and brightness as construction evidence.</>,
    <>
      Loss patches from about <Keep><Num>0.1</Num> ha</Keep>; areas are computed in <Num>{crs}</Num>
      {crs === 'EPSG:32642' ? (
        <>
          {' '}
          <Keep>(UTM zone 42N)</Keep>
        </>
      ) : null}
      .
    </>,
    <>
      Each patch is dated to a year window: loss dated <Num>2023</Num> became visible between summer <Num>2022</Num> and
      summer <Num>2023</Num>.
    </>,
    <>A presumed cause by rules: logging, fire (NBR drop and FIRMS hotspots) or natural degradation.</>,
    <>
      A priority score orders the patches for field checks.
      {rule ? (
        <span className="mt-1 block text-sm leading-relaxed text-ink-3 2xl:text-[15px]">{rule}</span>
      ) : loading ? (
        <Skeleton className={cn('mt-2 block h-3.5 w-4/5', BONE)} />
      ) : null}
    </>,
    <>
      Compared with Hansen GFC and checked against labelled points on the{' '}
      <a href="#/validation" className={LINK}>
        Validation
      </a>{' '}
      screen.
    </>,
  ];

  return (
    <ol className={cn(PANEL, 'flex min-w-0 flex-col px-6 py-3 sm:px-8 sm:py-4')}>
      {steps.map((step, i) => (
        <li key={i} className="flex gap-5 border-b border-ink/10 py-4 last:border-b-0">
          <span aria-hidden className="num w-6 shrink-0 pt-px text-[13px] leading-6 font-semibold text-forest">
            {String(i + 1).padStart(2, '0')}
          </span>
          <div className="min-w-0 text-[15px] leading-6 text-ink 2xl:text-base 2xl:leading-[26px]">{step}</div>
        </li>
      ))}
    </ol>
  );
}

function SeasonalPolicy() {
  return (
    <div className={cn(PANEL, 'flex min-w-0 flex-col gap-6 self-start p-6 sm:p-8')}>
      <Sketch name="composite" size={96} className="size-20 2xl:size-24" />
      <div>
        <p className="caps text-forest">Seasonal policy</p>
        <p className="mt-2 text-[22px] leading-tight font-extrabold tracking-[-0.01em] text-ink 2xl:text-[24px]">
          Only <Keep>July–August</Keep> scenes are used
        </p>
      </div>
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
      <div className={cn(PANEL, 'flex min-w-0 items-start gap-5 self-start p-6 sm:p-8')}>
        <Sketch name="satellite" size={96} className="size-20 2xl:size-24" />
        <div className="min-w-0">
          <p className="caps text-forest">Sensor</p>
          <p className="mt-2 text-[22px] leading-tight font-extrabold tracking-[-0.01em] text-ink 2xl:text-[24px]">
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
              {crs === 'EPSG:32642' ? (
                <>
                  {' '}
                  <Keep>(UTM zone 42N)</Keep>
                </>
              ) : null}
            </p>
          ) : null}
        </div>
      </div>

      <div className="min-w-0">
        <p className="caps text-forest">Credits</p>
        <ul className="mt-3 border-t-2 border-ink">
          {[...items, OSM_BOUNDARIES].map((t, i) => (
            <li
              key={i}
              className="border-b border-ink/10 py-3 text-[15px] leading-relaxed text-ink last:border-b-0 2xl:text-base"
            >
              {t}
            </li>
          ))}
        </ul>
        {items.length ? null : (
          <p className="mt-3 text-sm text-ink-3">The server metadata lists no other data credits.</p>
        )}
      </div>
    </div>
  );
}

/** The closing block, as deck slide 10: Deep Forest with the team picture. */
function Team() {
  return (
    <Reveal>
      <section
        aria-labelledby="about-team"
        className="grid min-w-0 overflow-hidden rounded-3xl bg-forest lg:@4xl:grid-cols-[minmax(0,1fr)_minmax(0,380px)]"
      >
        <div className="flex min-w-0 flex-col justify-center px-7 py-10 sm:px-10 lg:py-12 2xl:px-14">
          <Kicker index={4} className="text-signal">
            Team
          </Kicker>
          <h2
            id="about-team"
            className="mt-3 text-[34px] leading-[1.05] font-extrabold tracking-[-0.03em] text-ivory sm:text-[40px] 2xl:text-[46px]"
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
    <FinePrint>
      Method version <Num>{version || 'not reported'}</Num>, commit{' '}
      <span className="num" title={commit && commit !== shortCommit ? commit : undefined}>
        {shortCommit || 'not reported'}
      </span>
      , built <Num>{built ? formatDate(built) : 'date not reported'}</Num>.
    </FinePrint>
  );
}
