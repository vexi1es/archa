// Card actions (brief §3.2 item 9): Zoom, Export, Copy coordinates, Open in Google Earth (view only).
// One primary action in Signal Lime (Export); the others are quiet outline buttons and a link.
import { Download, ExternalLink, Loader2, Mountain, Printer, ZoomIn } from 'lucide-react';
import { useView } from '@/map/viewStore';
import { motion } from 'motion/react';
import { toast } from 'sonner';
import { downloadBlob, errorMessage, plainError, useExportZip } from '@/api/client';
import type { ExportRequest, PatchFeature } from '@/api/types';
import { rise } from '@/components/card/parts';
import { earthUrl } from '@/components/card/text';
import { Button } from '@/components/ui/button';
import { bboxPolygon, geometryBBox } from '@/lib/geo';
import { cn } from '@/lib/utils';
import { useUi } from '@/store/ui';

/** A press settles at 98 %: quick, no bounce, no hover lift. */
const MOTION = 'duration-(--duration-hover) ease-out active:scale-[0.98]';
const QUIET = cn(MOTION, 'h-9 min-w-0 rounded-xl border-ink/15 bg-paper px-3 text-[13.5px] font-semibold text-ink hover:border-ink/25 hover:bg-sage');

/** The export request for one patch: its outline, its year, its presumed cause. */
function patchExportRequest(f: PatchFeature): ExportRequest {
  const g = f.geometry;
  // ExportArea takes a Polygon; a MultiPolygon patch goes as its bounding box.
  const geometry = g.type === 'Polygon' ? g : bboxPolygon(geometryBBox(g));
  const p = f.properties;
  return { area: { type: 'polygon', geometry }, period: { from: p.year, to: p.year }, causes: [p.presumed_cause] };
}

export function CardActions({ feature, centre }: { feature: PatchFeature; centre: [number, number] | null }) {
  const exportZip = useExportZip();
  const id = feature.properties.id;

  const exportPatch = async () => {
    try {
      // The patch's own name, whatever the server proposes: one patch, one file named after it.
      const { blob } = await exportZip.mutateAsync(patchExportRequest(feature));
      const name = `archa_${id.replace(/[^\w.-]+/g, '_')}.zip`;
      downloadBlob(blob, name);
      toast.success(`Exported ${id}`, { description: name });
    } catch (e) {
      console.warn('[archa]', errorMessage(e));
      toast.error(`Couldn't export ${id}`, { description: plainError(e) });
    }
  };


  return (
    <motion.div {...rise(0)} className="flex flex-col gap-2 pt-8">
      <Button
        onClick={() => void exportPatch()}
        disabled={exportZip.isPending}
        aria-busy={exportZip.isPending || undefined}
        className={cn(MOTION, 'h-10 w-full gap-2 rounded-xl text-[13.5px] font-bold')}
      >
        {exportZip.isPending ? (
          <Loader2 className="size-[18px] animate-spin" aria-hidden />
        ) : (
          <Download className="size-[18px]" strokeWidth={2.25} aria-hidden />
        )}
        {/* "this patch": the header's Export opens the dialog for the whole selection; this one downloads at once */}
        {exportZip.isPending ? 'Exporting…' : 'Export this site'}
      </Button>
      <div className="grid grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] gap-2">
        <Button variant="outline" onClick={() => useUi.getState().focusPatch(id)} className={QUIET}>
          <ZoomIn aria-hidden />
          <span className="line">Zoom</span>
        </Button>
        <Button
          variant="outline"
          onClick={() => {
            if (useView.getState().terrain3d) useUi.getState().focusPatch(id);
            else useView.getState().set3d(true); // turning 3D on flies to the open site
          }}
          className={QUIET}
        >
          <Mountain aria-hidden />
          <span className="line">See it in 3D</span>
        </Button>
      </div>
      <Button asChild variant="outline" className={cn(QUIET, 'w-full')}>
        <a href={`#/site/${encodeURIComponent(id)}/passport`}>
          <Printer aria-hidden />
          <span className="line">Print passport</span>
        </a>
      </Button>
      {centre ? (
        <div className="flex h-8 min-w-0 items-center gap-2">
          <Button
            asChild
            variant="ghost"
            size="sm"
            className="-ml-2 h-8 min-w-0 rounded-lg px-2 text-[13.5px] font-semibold text-ink-2 duration-(--duration-hover) hover:bg-sage hover:text-ink"
          >
            <a href={earthUrl(centre[0], centre[1])} target="_blank" rel="noopener noreferrer">
              <ExternalLink aria-hidden />
              <span className="line">Open in Google Earth</span>
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          </Button>
          <span className="ml-auto shrink-0 rounded-full bg-sage px-2 text-[12px] leading-5 font-semibold text-ink-3">
            View only
          </span>
        </div>
      ) : null}
    </motion.div>
  );
}
