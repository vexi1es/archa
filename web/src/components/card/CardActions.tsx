// Card actions (brief §3.2 item 9): Zoom, Export, Copy coordinates, Open in Google Earth (view only).
import { Copy, Download, ExternalLink, Loader2, ZoomIn } from 'lucide-react';
import { toast } from 'sonner';
import { downloadBlob, errorMessage, useExportZip } from '@/api/client';
import type { ExportRequest, PatchFeature } from '@/api/types';
import { copyText, earthUrl } from '@/components/card/text';
import { Button } from '@/components/ui/button';
import { coordsForCopy } from '@/lib/format';
import { bboxPolygon, geometryBBox } from '@/lib/geo';
import { cn } from '@/lib/utils';
import { useUi } from '@/store/ui';

const HOVER = 'duration-(--duration-hover)';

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
      const { blob, filename } = await exportZip.mutateAsync(patchExportRequest(feature));
      const name = filename ?? `archa_${id.replace(/[^\w.-]+/g, '_')}.zip`;
      downloadBlob(blob, name);
      toast.success(`Exported ${id}`, { description: name });
    } catch (e) {
      toast.error(`Couldn't export ${id}`, { description: errorMessage(e) });
    }
  };

  const copyCoordinates = async () => {
    if (!centre) return;
    const text = coordsForCopy(centre[0], centre[1]);
    if (await copyText(text)) toast.success('Coordinates copied', { description: text });
    else toast.error("Couldn't copy the coordinates", { description: text });
  };

  return (
    <div className="flex flex-col gap-1.5 border-t pt-4">
      <div className="flex flex-wrap items-center gap-1.5">
        <Button variant="outline" size="sm" onClick={() => useUi.getState().focusPatch(id)} className={HOVER}>
          <ZoomIn aria-hidden />
          Zoom
        </Button>
        <Button
          size="sm"
          onClick={() => void exportPatch()}
          disabled={exportZip.isPending}
          aria-busy={exportZip.isPending || undefined}
          className={cn(HOVER, 'min-w-[6.25rem] font-semibold')}
        >
          {exportZip.isPending ? <Loader2 className="animate-spin" aria-hidden /> : <Download aria-hidden />}
          {exportZip.isPending ? 'Exporting…' : 'Export'}
        </Button>
        <Button variant="outline" size="sm" onClick={() => void copyCoordinates()} disabled={!centre} className={HOVER}>
          <Copy aria-hidden />
          Copy coordinates
        </Button>
      </div>
      {centre ? (
        <div className="flex items-center gap-2">
          <Button asChild variant="ghost" size="sm" className={cn(HOVER, '-ml-2.5 text-ivory')}>
            <a href={earthUrl(centre[0], centre[1])} target="_blank" rel="noopener noreferrer">
              <ExternalLink aria-hidden />
              Open in Google Earth
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          </Button>
          <span className="text-xs text-satellite">View only</span>
        </div>
      ) : null}
    </div>
  );
}
