// Validation screen (brief §3.4), as deck slide 07 come to life: "How often is Archa right?" in two rows of
// ten pictograms, then every number of the run in deck sections. Only numbers from the run files
// (GET /api/validation); missing numbers read "not measured" or "n too small", never a bare 0. Every block
// has its three states: loading (skeleton under its heading), empty with a reason, error with Retry (the
// whole request, or a block that cannot render its data).
import type { ReactNode } from 'react';
import { RotateCw } from 'lucide-react';
import type { Validation } from '@/api/types';
import { useValidation } from '@/api/client';
import { EmptyState, ErrorState, LoadingState } from '@/components/States';
import { Sketch } from '@/components/sketch';
import { Button } from '@/components/ui/button';
import { CommandBlock } from '@/components/validation/CommandBlock';
import { ValidationHero } from '@/components/validation/Hero';
import { LabelsDownload, Limitations } from '@/components/validation/Limitations';
import { StripKey } from '@/components/validation/MetricStrip';
import { BlockBoundary, FadeIn, FinePrint, PageSection, PageShell, Reveal } from '@/components/validation/PageShell';
import { SparseCanopy } from '@/components/validation/SparseCanopy';
import { CountsTable, DistrictTable, ForestMaskTable, LossTable } from '@/components/validation/tables';
import { asList, byVersion, finite, isOurs, versionPlain } from '@/components/validation/metric';

const KICKER = 'Validation';
const TITLE = 'How often is Archa right?';

export default function ValidationPage() {
  const q = useValidation();
  const retry = () => void q.refetch();
  const v: Validation | null = q.data && typeof q.data === 'object' ? q.data : null;

  if (!v && q.isError && !q.isFetching) {
    return (
      <PageShell kicker={KICKER} title={TITLE}>
        <ErrorState title="Couldn't load the validation results" error={q.error} onRetry={retry} />
      </PageShell>
    );
  }

  if (!v && q.isSuccess) {
    return (
      <PageShell kicker={KICKER} title={TITLE}>
        <EmptyState
          title="No validation results"
          reason="The server returned an empty validation file for this run."
          action={
            <Button variant="outline" size="sm" onClick={retry}>
              <RotateCw aria-hidden />
              Retry
            </Button>
          }
        />
      </PageShell>
    );
  }

  // Loading keeps the section headings in place, so the page does not jump when the numbers arrive.
  const body = (label: string, render: (v: Validation) => ReactNode, rows = 3) =>
    v ? (
      <BlockBoundary label={label} onRetry={retry}>
        <FadeIn>{render(v)}</FadeIn>
      </BlockBoundary>
    ) : (
      <LoadingState rows={rows} label={`Loading ${label}`} />
    );

  return (
    <PageShell
      kicker={KICKER}
      title={TITLE}
      finePrint={
        <FinePrint>
          “X of 10” is the measured share rounded to the nearest tenth; the tables give the exact counts and
          intervals. A sample of points is not area-wide accuracy.
        </FinePrint>
      }
    >
      <Reveal>
        <BlockBoundary label="the summary" onRetry={retry}>
          <ValidationHero v={v} />
        </BlockBoundary>
      </Reveal>

      <PageSection
        index={1}
        kicker="Loss detection"
        title="Precision, recall and F1 by method"
        // while loading, a bone holds the note's line, so the table below does not move when it arrives (MO-09)
        note={
          v ? (
            <LossNote v={v} />
          ) : (
            <span
              aria-hidden
              className="inline-block h-3.5 w-80 max-w-full animate-pulse rounded-md bg-ink/[0.06] align-middle motion-reduce:animate-none"
            />
          )
        }
      >
        {body('loss detection', (v) => <LossBlock v={v} />, 4)}
      </PageSection>

      <PageSection index={2} kicker="By district" title="Loss detection by district">
        {body('the district scores', (v) => <DistrictBlock v={v} />)}
      </PageSection>

      <PageSection index={3} kicker="Forest mask" title="Forest mask by product">
        {body('the forest mask scores', (v) => <ForestMaskBlock v={v} />)}
      </PageSection>

      <PageSection index={4} kicker="Sparse canopy" title="Sparse canopy: the Zaamin test">
        {body('the sparse-canopy test', (v) => <SparseCanopy rows={asList(v.sparse_canopy)} />, 2)}
      </PageSection>

      <PageSection
        index={5}
        kicker="Limitations"
        title="What can still fool it"
        aside={<Sketch name="presumed" size={96} className="size-20 2xl:size-24" />}
      >
        {body('the limitations', (v) => <Limitations items={asList(v.limitations)} />)}
      </PageSection>

      <PageSection index={6} kicker="Reproduce" title="Anyone can repeat it">
        {body('the command', (v) => <ReproduceBlock v={v} />, 2)}
      </PageSection>
    </PageShell>
  );
}

/** Said once: the three methods are scored on the same labelled points. */
function LossNote({ v }: { v: Validation }) {
  const methods = asList(v.loss).length;
  if (!methods) return null;
  const n = finite(v.n_points) && v.n_points > 0 ? v.n_points : null;
  const who = methods === 1 ? 'Scored' : methods === 3 ? 'All three methods are scored' : `All ${methods} methods are scored`;
  const same = methods === 1 ? 'on' : 'on the same';
  return n !== null ? (
    <>
      {who} {same} <span className="num">{n}</span> labelled points.
    </>
  ) : (
    <>
      {who} {same} labelled points (number not reported).
    </>
  );
}

function LossBlock({ v }: { v: Validation }) {
  const rows = asList(v.loss);
  if (!rows.length) return <EmptyState title="Not measured" reason="This run reports no loss-detection scores." />;
  const ours = rows.filter((r) => isOurs(r.version)).map((r) => versionPlain(r.version));
  const others = byVersion(rows.filter((r) => !isOurs(r.version))).map((r) => versionPlain(r.version));
  return (
    <>
      <LossTable rows={rows} />
      <p className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[13px] leading-5 text-ink-3 2xl:text-sm">
        {ours.length ? (
          <span className="flex items-center gap-2">
            <StripKey ours />
            {ours.join(', ')}
          </span>
        ) : null}
        {others.length ? (
          <span className="flex items-center gap-2">
            <StripKey ours={false} />
            {others.length > 1 ? `${others.slice(0, -1).join(', ')} and ${others.at(-1)}` : others[0]}
          </span>
        ) : null}
        <span>Dot: the value. Line: its 95% interval.</span>
      </p>
      <h3 className="caps mt-14 text-forest">Point counts</h3>
      <div className="mt-4">
        <CountsTable rows={rows} />
      </div>
    </>
  );
}

function DistrictBlock({ v }: { v: Validation }) {
  const rows = asList(v.loss_by_district);
  if (!rows.length) return <EmptyState title="Not measured by district" reason="This run reports no per-district scores." />;
  return <DistrictTable rows={rows} />;
}

function ForestMaskBlock({ v }: { v: Validation }) {
  const rows = asList(v.forest_mask);
  if (!rows.length) return <EmptyState title="Not measured" reason="This run reports no forest-mask scores." />;
  return <ForestMaskTable rows={rows} />;
}

function ReproduceBlock({ v }: { v: Validation }) {
  const command = typeof v.command === 'string' ? v.command.trim() : '';
  return (
    <div className="grid gap-5 lg:@4xl:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] 2xl:gap-6">
      {command ? (
        <CommandBlock command={command} />
      ) : (
        <EmptyState
          title="No command recorded"
          reason="This run does not report the command that produced these numbers."
          className="rounded-3xl bg-sage px-7 py-6"
        />
      )}
      <LabelsDownload labelsCsv={v.labels_csv} />
    </div>
  );
}
