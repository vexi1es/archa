// Data screen: every deliverable of the run with its size, licence and a download, from GET /api/downloads
// (server/downloads.py). Files that do not exist in this build are simply not listed.
import { useRef } from 'react';
import { motion, useInView } from 'motion/react';
import { Download, FileText } from 'lucide-react';
import { ErrorState, LoadingState } from '@/components/States';
import { Sketch, type SketchName } from '@/components/sketch';
import { FinePrint, PageSection, PageShell, PRINT_SHOW, REVEAL, VIEWPORT } from '@/components/validation/PageShell';
import { formatBytes, useDownloads, type DownloadItem } from '@/components/validation/pagesApi';
import { cn } from '@/lib/utils';

const GROUPS: { id: string; title: string; icon: SketchName }[] = [
  { id: 'Loss patches', title: 'Loss patches', icon: 'patch' },
  { id: 'Rasters', title: 'Rasters, 10 m', icon: 'pixels' },
  { id: 'Tables', title: 'Tables', icon: 'layers' },
  { id: 'Validation', title: 'Validation', icon: 'target' },
  { id: 'Reports', title: 'Reports and notebook', icon: 'code' },
];

const DOC = new Set(['MD', 'JSON', 'CSV']);

export default function DataPage() {
  const q = useDownloads();
  const items = q.data?.items ?? [];
  const total = items.reduce((s, x) => s + (x.bytes || 0), 0);
  return (
    <PageShell
      title="Take the data"
      lead={
        q.data ? (
          <p>
            Every file behind the map, <span className="tabular-nums">{items.length}</span> files,{' '}
            <span className="tabular-nums">{formatBytes(total)}</span> in all. Reuse them freely with credit.
          </p>
        ) : (
          <p>Every file behind the map, free to reuse with credit.</p>
        )
      }
      aside={<Sketch name="export" size={220} className="size-[172px] 2xl:size-[208px]" />}
      finePrint={q.data ? <FinePrint lead="Licences">{q.data.licence_note}</FinePrint> : undefined}
    >
      {q.isError && !q.data ? (
        <ErrorState title="Couldn't load the file list" error={q.error} onRetry={() => void q.refetch()} />
      ) : !q.data ? (
        <LoadingState rows={8} label="Loading the file list" />
      ) : (
        <>
          {GROUPS.map((g) => {
            const rows = items.filter((x) => x.group === g.id);
            if (!rows.length) return null;
            return (
              <PageSection key={g.id} title={g.title} aside={<Sketch name={g.icon} size={80} className="size-16 2xl:size-20" />}>
                <FileList rows={rows} />
              </PageSection>
            );
          })}
          <PageSection title="Your own area">
            <p className="max-w-[62ch] text-[16px] leading-relaxed text-ink-2">
              On the{' '}
              <a href="#/map" className="font-semibold text-ink underline decoration-satellite underline-offset-4 hover:decoration-forest">
                map
              </a>
              , pick a district or draw an area and a period, then export: the patches inside it as GeoJSON, CSV and
              Shapefile in one zip.
            </p>
          </PageSection>
        </>
      )}
    </PageShell>
  );
}

function FileList({ rows }: { rows: DownloadItem[] }) {
  const ref = useRef<HTMLUListElement>(null);
  const inView = useInView(ref, VIEWPORT);
  return (
    <ul ref={ref} className="min-w-0 border-t-2 border-ink">
      {rows.map((r, i) => {
        const doc = r.format === 'MD';
        return (
          <motion.li
            key={r.id}
            initial={{ opacity: 0, y: 8 }}
            animate={inView ? { opacity: 1, y: 0 } : undefined}
            transition={{ ...REVEAL, delay: i * 0.04 }}
            className={cn('group relative flex min-w-0 items-center gap-4 rounded-xl border-b border-ink/10 py-3.5 transition-colors duration-(--duration-hover) hover:bg-sage/60 has-[a:focus-visible]:bg-sage/60', PRINT_SHOW)}
          >
            <span className="num grid h-9 w-14 shrink-0 place-items-center rounded-lg bg-sage text-[11.5px] font-semibold text-forest">
              {r.format === 'GEOJSON' ? 'JSON' : r.format === 'IPYNB' ? 'NB' : r.format}
            </span>
            <div className="min-w-0 flex-1">
              <p className="line text-[15.5px] leading-6 font-bold text-ink" title={r.title}>
                {r.title}
              </p>
              <p className="line text-[13px] leading-5 text-ink-3" title={`${r.path}. ${r.note}`}>
                <span className="sm:hidden">
                  <span className="tabular-nums">{formatBytes(r.bytes)}</span>, {r.licence}
                </span>
                <span className="max-sm:hidden">
                  <span className="num">{r.path}</span>, {r.note}
                </span>
              </p>
            </div>
            <span className="w-16 shrink-0 text-right text-[13.5px] text-ink-2 tabular-nums max-sm:hidden">
              {r.approx ? '≈' : ''}
              {formatBytes(r.bytes)}
            </span>
            <span className="line w-44 shrink-0 text-[13px] text-ink-3 max-lg:hidden" title={r.licence}>
              {r.licence}
            </span>
            {doc || DOC.has(r.format) ? (
              <a
                href={`${r.url}?inline=1`}
                target="_blank"
                rel="noreferrer"
                aria-label={`Open ${r.title}`}
                className="relative z-10 grid size-11 shrink-0 place-items-center rounded-full text-ink-2 transition-colors duration-(--duration-hover) outline-none hover:bg-sage-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-forest/60 max-sm:hidden"
              >
                <FileText className="size-[18px]" aria-hidden />
              </a>
            ) : (
              <span aria-hidden className="size-11 shrink-0 max-sm:hidden" />
            )}
            <a
              href={r.url}
              download={r.name}
              aria-label={`Download ${r.title}, ${formatBytes(r.bytes)}`}
              className="grid size-11 shrink-0 place-items-center rounded-full bg-signal text-ink shadow-[0_6px_16px_-8px_rgb(120_170_40/0.8)] transition-transform duration-(--duration-hover) outline-none group-hover:-translate-y-0.5 focus-visible:ring-2 focus-visible:ring-forest/60 focus-visible:ring-offset-2 after:absolute after:inset-0 after:rounded-xl after:content-['']"
            >
              <Download className="size-[18px]" aria-hidden />
            </a>
          </motion.li>
        );
      })}
    </ul>
  );
}
