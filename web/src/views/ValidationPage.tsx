// Validation screen (brief §3.4): only numbers from the run files (GET /api/validation).
// Missing numbers read "not measured" or "n too small", never a bare 0. Every block has its three
// states: loading (skeleton under its heading), empty with a reason, error with Retry (the whole
// request, or a block that cannot render its data).
import type { ReactNode } from 'react';
import { RotateCw } from 'lucide-react';
import type { Validation } from '@/api/types';
import { useValidation } from '@/api/client';
import { EmptyState, ErrorState, LoadingState } from '@/components/States';
import { Button } from '@/components/ui/button';
import { CommandBlock } from '@/components/validation/CommandBlock';
import { Limitations } from '@/components/validation/Limitations';
import { BlockBoundary, FadeIn, PageSection, PageShell } from '@/components/validation/PageShell';
import { SparseCanopySentence } from '@/components/validation/SparseCanopy';
import { CountsTable, DistrictTable, ForestMaskTable, LossTable } from '@/components/validation/tables';
import { asList, finite } from '@/components/validation/metric';

const TITLE = 'Validation';

export default function ValidationPage() {
  const q = useValidation();
  const retry = () => void q.refetch();
  const v: Validation | null = q.data && typeof q.data === 'object' ? q.data : null;

  if (!v && q.isError && !q.isFetching) {
    return (
      <PageShell title={TITLE}>
        <ErrorState title="Couldn't load the validation results" error={q.error} onRetry={retry} />
      </PageShell>
    );
  }

  if (!v && q.isSuccess) {
    return (
      <PageShell title={TITLE}>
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
    <PageShell title={TITLE}>
      <PageSection order={0} title="Loss detection" note={v ? <LossNote v={v} /> : undefined}>
        {body('loss detection', (v) => <LossBlock v={v} />, 4)}
      </PageSection>

      <PageSection order={1} title="By district">
        {body('the district scores', (v) => <DistrictBlock v={v} />)}
      </PageSection>

      <PageSection order={2} title="Forest mask">
        {body('the forest mask scores', (v) => <ForestMaskBlock v={v} />)}
      </PageSection>

      <PageSection order={3} title="Sparse canopy (Zaamin test)">
        {body('the sparse-canopy test', (v) => <SparseCanopyBlock v={v} />, 2)}
      </PageSection>

      <PageSection order={4} title="Limitations">
        {body('the limitations', (v) => <Limitations items={asList(v.limitations)} labelsCsv={v.labels_csv} />)}
      </PageSection>

      <PageSection order={5} title="Reproduce">
        {body('the command', (v) => <ReproduceBlock v={v} />, 1)}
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
  return (
    <>
      <LossTable rows={rows} />
      <h3 className="mt-10 text-[15px] font-bold text-ivory 2xl:text-base">Point counts</h3>
      <div className="mt-3">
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

function SparseCanopyBlock({ v }: { v: Validation }) {
  const rows = asList(v.sparse_canopy);
  if (!rows.length) return <EmptyState title="Not measured" reason="This run reports no sparse-canopy test." />;
  return (
    <div className="flex max-w-[90ch] flex-col gap-2.5 text-[15px] leading-relaxed text-ivory 2xl:text-base">
      {rows.map((r, i) => (
        <p key={`${r.product}-${i}`}>
          <SparseCanopySentence row={r} />
        </p>
      ))}
    </div>
  );
}

function ReproduceBlock({ v }: { v: Validation }) {
  const command = typeof v.command === 'string' ? v.command.trim() : '';
  if (!command) {
    return (
      <EmptyState title="No command recorded" reason="This run does not report the command that produced these numbers." />
    );
  }
  return <CommandBlock command={command} />;
}
