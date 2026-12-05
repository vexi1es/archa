// Export dialog (brief §3.3, §5.6): choose the area, loss years and causes, see "N patches will be exported"
// before pressing anything, then POST /api/export and save the zip.
//
// The dialog edits the same filters as the left panel (useUi), and the counter comes from useSelection(), which
// applies the selection rule of src/lib/select.ts: intersects the area, year in the period, cause in the filter.
// The server applies the same rule, so the number here is the number of patches in the zip.
//
// Deck look: the hand-drawn export sketch by a bold title, each choice on its own sage block, the count as a big
// Deep Forest number, and one Signal Lime button.
import { useEffect } from 'react';
import { motion } from 'motion/react';
import { Download, LoaderCircle, RotateCw, TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import { ApiError, downloadBlob, errorMessage, useExportZip, useMeta } from '@/api/client';
import type { ExportArea, Meta } from '@/api/types';
import { AreaPicker } from '@/components/AreaPicker';
import { CauseFilter, PeriodFilter } from '@/components/Filters';
import { Sketch } from '@/components/sketch';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { formatArea, formatInt } from '@/lib/format';
import { geometryBBox, type BBox } from '@/lib/geo';
import { DUR, EASE_OUT } from '@/lib/motion';
import { emptyReason } from '@/lib/reasons';
import { toExportRequest } from '@/lib/select';
import { DEFAULT_LOSS_YEARS, useSelection } from '@/lib/useSelection';
import { useUi } from '@/store/ui';

/** The option blocks fade in and rise 6 px, 40 ms apart, when the dialog opens. */
const appear = (i: number) => ({
  initial: { opacity: 0, y: 6 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: DUR.panel, ease: EASE_OUT, delay: 0.04 + i * 0.04 },
});

/**
 * The area sent to the server. "Both districts" has no ExportArea of its own, so it goes as the box around the
 * districts: every patch lies inside a district, so the server selects the same patches the counter shows.
 */
function requestArea(area: ExportArea | null, meta: Meta | undefined): ExportArea | null {
  if (area) return area;
  const boxes = (meta?.districts.features ?? []).filter((f) => f.geometry).map((f) => geometryBBox(f.geometry));
  if (!boxes.length) return null;
  const bbox: BBox = [
    Math.min(...boxes.map((b) => b[0])),
    Math.min(...boxes.map((b) => b[1])),
    Math.max(...boxes.map((b) => b[2])),
    Math.max(...boxes.map((b) => b[3])),
  ];
  return { type: 'view', bbox };
}

/** Same name the server gives (`archa_{area}_{from}-{to}.zip`), for when Content-Disposition is missing. */
function fallbackName(area: ExportArea | null, names: string[], from: number, to: number): string {
  const label = area
    ? area.type === 'district' || area.type === 'protected_area'
      ? area.name
      : area.type
    : names.join('_') || 'all';
  return `archa_${label.replace(/ /g, '_')}_${from}-${to}.zip`;
}

export function ExportDialog() {
  const open = useUi((s) => s.exportOpen);
  const setOpen = useUi((s) => s.setExportOpen);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] gap-0 overflow-y-auto rounded-2xl bg-paper p-0 shadow-[0_24px_64px_-16px_rgb(11_13_12/0.3)] ring-ink/10 sm:max-w-[460px]">
        <DialogHeader className="flex-row items-center gap-4 px-6 pt-5 pr-12 pb-0">
          <Sketch name="export" size={60} className="-my-1 -ml-1" />
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <DialogTitle className="text-[20px] leading-6 font-extrabold tracking-[-0.01em] text-ink">
              Export loss patches
            </DialogTitle>
            <DialogDescription className="text-[13px] leading-5 text-ink-2">
              One zip: patches as GeoJSON, Shapefile and CSV, with a summary, attribution and metadata.
            </DialogDescription>
          </div>
        </DialogHeader>
        {open ? <ExportBody onDone={() => setOpen(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function ExportBody({ onDone }: { onDone: () => void }) {
  const meta = useMeta();
  const sel = useSelection();
  const area = useUi((s) => s.area);
  const period = useUi((s) => s.period);
  const causes = useUi((s) => s.causes);
  const exporter = useExportZip();
  const years = meta.data?.years.loss ?? DEFAULT_LOSS_YEARS;
  const count = sel.summary.count;
  const counting = sel.isLoading;
  const sendArea = requestArea(area, meta.data);
  const canExport = !counting && !sel.error && count > 0 && !!sendArea && !exporter.isPending;

  // A new choice makes an old error stale.
  const { reset } = exporter;
  useEffect(() => reset(), [area, period, causes, reset]);

  const run = () => {
    if (!sendArea) return;
    const districts = (meta.data?.districts.features ?? []).map((f) => f.properties.name).filter(Boolean);
    exporter.mutate(toExportRequest(sendArea, period, causes), {
      onSuccess: ({ blob, filename }) => {
        // "Both districts" travels as a box; name the file after the districts, not "view".
        const name = !area || !filename ? fallbackName(area, districts, period.from, period.to) : filename;
        downloadBlob(blob, name);
        toast.success(`Saved ${name}`, {
          description: `${formatInt(count)} ${count === 1 ? 'patch' : 'patches'}, ${formatArea(sel.summary.areaHa)}`,
        });
        onDone();
      },
    });
  };

  return (
    <>
      {/* The period and cause pickers are shared with the left panel; here their headings take the deck's
          caps label and their own top margins give way to the blocks' padding. */}
      <div className="flex flex-col gap-2 px-6 pt-4 pb-5 [&_h3]:caps [&_h3]:text-forest">
        <motion.section
          {...appear(0)}
          aria-labelledby="export-area-label"
          className="rounded-2xl bg-sage px-4 pt-3.5 pb-4"
        >
          <h3 id="export-area-label" className="mb-3">
            Area
          </h3>
          <AreaPicker compact />
        </motion.section>
        <motion.div {...appear(1)} className="rounded-2xl bg-sage px-4 pt-3.5 pb-3 [&>div]:mt-0">
          <PeriodFilter years={years} idPrefix="export" />
        </motion.div>
        <motion.div {...appear(2)} className="rounded-2xl bg-sage px-4 pt-3.5 pb-2.5 [&>div]:mt-0">
          <CauseFilter idPrefix="export" />
        </motion.div>
      </div>

      {/* One line: the count, its words and the area they cover, so all three stay above the sticky footer. */}
      <div className="min-h-[58px] px-6 pb-5" aria-live="polite">
        {sel.error ? (
          <p className="flex items-start gap-2.5 text-[13px] leading-5 text-ink">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
            <span className="min-w-0 flex-1 break-words">Couldn't count the patches: {errorMessage(sel.error)}</span>
          </p>
        ) : counting ? (
          <div className="flex h-[34px] items-center gap-3" role="status" aria-label="Counting patches">
            <Skeleton className="h-7 w-56 rounded-full bg-sage-2/80" />
            <Skeleton className="ml-auto h-3.5 w-20 rounded-full bg-sage-2/80" style={{ animationDelay: '110ms' }} />
          </div>
        ) : count > 0 ? (
          <p className="flex min-w-0 items-baseline gap-2.5">
            <motion.span
              key={count}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: DUR.panel, ease: EASE_OUT }}
              className="num shrink-0 text-[34px] leading-none font-semibold tracking-tight text-forest"
            >
              {formatInt(count)}
            </motion.span>
            <span className="line min-w-0 text-[15px] font-bold text-ink">
              {count === 1 ? 'patch' : 'patches'} will be exported
            </span>
            <span className="num ml-auto shrink-0 pl-2 text-[13px] text-ink-2">{formatArea(sel.summary.areaHa)}</span>
          </p>
        ) : (
          <p className="text-[13.5px] leading-5 font-semibold text-ink-2">
            {sel.areaMissing
              ? emptyReason({ areaMissing: true, area, period, causes })
              : causes.length === 0
                ? 'No cause is selected'
                : `No loss patches in ${period.from}–${period.to} for this area`}
          </p>
        )}

        {exporter.isError ? (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2.5 rounded-xl border border-destructive/25 bg-destructive/[0.06] p-3"
          >
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
            <p className="min-w-0 flex-1 text-[13px] leading-5 break-words text-ink">
              {exporter.error instanceof ApiError && exporter.error.status === 422 ? '' : 'Export failed. '}
              {errorMessage(exporter.error)}
            </p>
            <Button
              variant="outline"
              size="sm"
              className="h-8 shrink-0 rounded-full border-ink/20 bg-paper px-3 font-bold text-ink hover:bg-sage"
              onClick={run}
              disabled={!canExport}
            >
              <RotateCw aria-hidden />
              Retry
            </Button>
          </div>
        ) : null}
      </div>

      {/* Sticky: on a short screen the body scrolls and Export stays in reach. */}
      <DialogFooter className="sticky bottom-0 mx-0 mb-0 flex-row items-center justify-end gap-2 rounded-b-2xl border-t border-ink/[0.08] bg-paper/95 px-6 py-3.5 backdrop-blur-sm">
        <Button
          variant="ghost"
          onClick={onDone}
          className="h-10 rounded-xl px-4 text-[14px] font-semibold text-ink-2 duration-(--duration-hover) hover:bg-sage hover:text-ink"
        >
          Cancel
        </Button>
        <Button
          onClick={run}
          disabled={!canExport}
          className="h-10 min-w-[148px] gap-2 rounded-xl px-4 text-[14px] font-bold duration-(--duration-hover) ease-out hover:-translate-y-px active:scale-[0.98]"
        >
          {exporter.isPending ? (
            <LoaderCircle className="size-[18px] animate-spin" aria-hidden />
          ) : (
            <Download className="size-[18px]" strokeWidth={2.25} aria-hidden />
          )}
          {exporter.isPending ? 'Preparing zip' : 'Export zip'}
        </Button>
      </DialogFooter>
    </>
  );
}
