// Card actions (brief §3.2 item 9; SPEC v2 §4 E; critic CR-23): the two main actions, "Export this site" (full
// width, secondary: the header's Export stays the one lime primary on the screen) and "Print passport", then one
// "Open in…" menu for the outside views (Esri Wayback, Google Earth, directions). Zoom and 3D sit in the card
// header as icon buttons.
import { ChevronDown, Download, ExternalLink, History, Loader2, Navigation, Printer } from 'lucide-react';
import { motion } from 'motion/react';
import { toast } from 'sonner';
import { downloadBlob, errorMessage, plainError, useExportZip } from '@/api/client';
import type { ExportRequest, PatchFeature } from '@/api/types';
import { rise, SECTION_GAP } from '@/components/card/parts';
import { navigateUrl, SECONDARY_SM, waybackUrl } from '@/components/card/sections';
import { earthUrl } from '@/components/card/text';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { bboxPolygon, geometryBBox } from '@/lib/geo';
import { cn } from '@/lib/utils';

/** SPEC §2.8 secondary, size md (36 px): the same outline pill as the small one, a step larger. */
const SECONDARY_MD = cn(SECONDARY_SM, 'h-9 px-4 text-body');
/** A row of the "Open in…" menu (SPEC §2.10 menu item). */
const ITEM =
  'flex h-9 min-w-0 items-center gap-2.5 rounded-md px-2.5 text-body text-ink transition-colors duration-(--duration-hover) hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:outline-none [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-ink-3';

/** The export request for one site: its outline, its year, its presumed cause. */
function patchExportRequest(f: PatchFeature): ExportRequest {
  const g = f.geometry;
  // ExportArea takes a Polygon; a MultiPolygon site goes as its bounding box.
  const geometry = g.type === 'Polygon' ? g : bboxPolygon(geometryBBox(g));
  const p = f.properties;
  return { area: { type: 'polygon', geometry }, period: { from: p.year, to: p.year }, causes: [p.presumed_cause] };
}

export function CardActions({ feature, centre }: { feature: PatchFeature; centre: [number, number] | null }) {
  const exportZip = useExportZip();
  const id = feature.properties.id;

  const exportPatch = async () => {
    try {
      // The site's own name, whatever the server proposes: one site, one file named after it.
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
    <motion.div {...rise(0)} className={cn(SECTION_GAP, 'flex flex-col gap-2')}>
      <button
        type="button"
        onClick={() => void exportPatch()}
        disabled={exportZip.isPending}
        aria-busy={exportZip.isPending || undefined}
        className={cn(SECONDARY_MD, 'w-full')}
      >
        {exportZip.isPending ? <Loader2 className="animate-spin" aria-hidden /> : <Download aria-hidden />}
        {/* "this site": the header's Export opens the dialog for the whole selection; this one downloads at once */}
        {exportZip.isPending ? 'Exporting…' : 'Export this site'}
      </button>
      <div className="grid grid-cols-2 gap-2">
        <a href={`#/site/${encodeURIComponent(id)}/passport`} className={SECONDARY_SM}>
          <Printer aria-hidden />
          <span className="line">Print passport</span>
        </a>
        {centre ? (
          <Popover>
            <PopoverTrigger asChild>
              <button type="button" className={SECONDARY_SM}>
                <ExternalLink aria-hidden />
                <span className="line">Open in…</span>
                <ChevronDown className="-mr-1 text-ink-3" aria-hidden />
              </button>
            </PopoverTrigger>
            <PopoverContent side="top" align="end" className="w-[248px] p-1">
              <nav aria-label="Open this site in" className="flex flex-col">
                <a href={waybackUrl(centre[0], centre[1])} target="_blank" rel="noopener noreferrer" className={ITEM}>
                  <History aria-hidden />
                  <span className="line min-w-0 flex-1">High-resolution history</span>
                  <span className="shrink-0 text-caption text-ink-3">Esri Wayback</span>
                </a>
                <a href={earthUrl(centre[0], centre[1])} target="_blank" rel="noopener noreferrer" className={ITEM}>
                  <ExternalLink aria-hidden />
                  <span className="line min-w-0 flex-1">Google Earth</span>
                  <span className="shrink-0 text-caption text-ink-3">View only</span>
                </a>
                <a href={navigateUrl(centre[0], centre[1])} target="_blank" rel="noopener noreferrer" className={ITEM}>
                  <Navigation aria-hidden />
                  <span className="line min-w-0 flex-1">Directions</span>
                  <span className="shrink-0 text-caption text-ink-3">Google Maps</span>
                </a>
              </nav>
            </PopoverContent>
          </Popover>
        ) : null}
      </div>
    </motion.div>
  );
}
