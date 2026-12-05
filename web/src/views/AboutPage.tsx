// About / Method screen (brief §3.5): the method in steps, seasonal policy, data and licences, team,
// build stamp. Wording stays with the facts of the brief: every patch is presumed and requires a field
// check. Server-driven parts (priority rule, credits, build stamp) come from GET /api/meta.
import type { ReactNode } from 'react';
import { useMeta } from '@/api/client';
import type { Meta } from '@/api/types';
import { OSM_BOUNDARIES, serverCredits } from '@/components/about/credits';
import { ErrorState, LoadingState } from '@/components/States';
import { Skeleton } from '@/components/ui/skeleton';
import { FadeIn, PageSection, PageShell } from '@/components/validation/PageShell';
import { formatDate } from '@/lib/format';

const PROSE = 'max-w-[66ch] text-[15px] leading-relaxed text-ivory 2xl:text-base';
const LINK =
  'font-semibold text-ivory underline decoration-satellite underline-offset-4 outline-none transition-colors duration-(--duration-hover) hover:decoration-signal focus-visible:rounded-sm focus-visible:ring-3 focus-visible:ring-ring/50';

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
      title="About"
      lead={
        <>
          A map of presumed forest loss in Bostanlyk and Zaamin districts, Uzbekistan, from summer <Num>{base}</Num> to
          summer <Num>{last}</Num>: how many hectares, in which year, the presumed cause, and which patches to check
          first in the field.
        </>
      }
    >
      <div className="grid gap-14 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:gap-x-16">
        <div className="flex min-w-0 flex-col gap-14">
          <PageSection order={0} title="Method">
            <MethodSteps meta={m} loading={loading} />
          </PageSection>

          <PageSection order={1} title="Seasonal policy">
            <p className={PROSE}>
              Only <Keep>July–August</Keep> scenes are used: trees are in leaf, slopes are free of snow, and phenology is
              comparable from year to year.
            </p>
          </PageSection>
        </div>

        <div className="flex min-w-0 flex-col gap-14">
          <PageSection order={2} title="Data and licences">
            {loading ? (
              <LoadingState rows={4} label="Loading data credits" />
            ) : failed ? (
              <ErrorState title="Couldn't load the data credits" error={meta.error} onRetry={() => void meta.refetch()} />
            ) : (
              <FadeIn>
                <Credits meta={m} />
              </FadeIn>
            )}
          </PageSection>

          <PageSection order={3} title="Team">
            <p className={PROSE}>Team Archa, Uzspace Hackathon 2026, Challenge 4: Deforestation Detection.</p>
          </PageSection>
        </div>
      </div>

      <BuildStamp meta={m} loading={loading} />
    </PageShell>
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
      Loss patches from about <Num>0.1</Num> ha; areas are computed in <Num>{crs}</Num>
      {crs === 'EPSG:32642' ? ' (UTM zone 42N)' : ''}.
    </>,
    <>
      Each patch is dated to a year window: loss dated <Num>2023</Num> became visible between summer <Num>2022</Num> and
      summer <Num>2023</Num>.
    </>,
    <>A presumed cause by rules: logging, fire (NBR drop and FIRMS hotspots) or natural degradation.</>,
    <>
      A priority score orders the patches for field checks.
      {rule ? (
        <span className="mt-1 block text-sm leading-relaxed text-satellite 2xl:text-[15px]">{rule}</span>
      ) : loading ? (
        <Skeleton className="mt-2 block h-3.5 w-4/5 bg-ivory/[0.06]" />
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
    <>
      <ol className="max-w-[66ch] list-decimal space-y-2.5 pl-6 text-[15px] leading-relaxed text-ivory marker:font-mono marker:text-sm marker:text-satellite 2xl:text-base">
        {steps.map((step, i) => (
          <li key={i} className="pl-1.5">
            {step}
          </li>
        ))}
      </ol>
      <p className="mt-6 max-w-[66ch] border-l-2 border-signal pl-4 text-[15px] leading-relaxed font-semibold text-ivory 2xl:text-base">
        Every patch is presumed from satellite evidence and requires a field check.
      </p>
    </>
  );
}

function Credits({ meta }: { meta: Meta | undefined }) {
  const items = serverCredits(meta);
  return (
    <>
      <ul className="divide-y">
        {[...items, OSM_BOUNDARIES].map((t, i) => (
          <li key={i} className="py-2.5 text-[15px] leading-relaxed text-ivory first:pt-0 2xl:text-base">
            {t}
          </li>
        ))}
      </ul>
      {items.length ? null : (
        <p className="mt-3 text-sm text-satellite">The server metadata lists no other data credits.</p>
      )}
    </>
  );
}

function BuildStamp({ meta, loading }: { meta: Meta | undefined; loading: boolean }) {
  const commit = text(meta?.build?.commit);
  const shortCommit = /^[0-9a-f]{12,64}$/i.test(commit) ? commit.slice(0, 7) : commit;
  const built = text(meta?.build?.built_at);
  const version = text(meta?.method_version);

  return (
    <footer className="border-t pt-5">
      {loading ? (
        <Skeleton className="h-4 w-80 max-w-full bg-ivory/[0.06]" />
      ) : meta ? (
        <p className="num text-xs leading-5 text-satellite" title={commit && commit !== shortCommit ? commit : undefined}>
          Method version {version || 'not reported'}, commit {shortCommit || 'not reported'}, built{' '}
          {built ? formatDate(built) : 'date not reported'}
        </p>
      ) : (
        <p className="num text-xs leading-5 text-satellite">Build stamp not available: the server metadata did not load.</p>
      )}
    </footer>
  );
}
