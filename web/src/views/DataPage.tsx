// Data screen: every deliverable of the run with its size, licence and a download, from GET /api/downloads
// (server/downloads.py). Files that do not exist in this build are simply not listed. A group this page does not
// know yet still shows (under "Other files"), so the rows always add up to the totals line in the header.
//
// Look (spec v2 §4 H, DECISIONS §2): a compact header at the page gutter, like the map's (breadcrumb `small` ink-3,
// one H1 `display`, one subline `lead`, 96 px art), so the first table starts high; deck tables with a 2 px ink rule
// under each sentence-case `heading` and the section sketch inline at 48 px. Rows: name `body` semibold; format,
// size and licence `small`; path `num caption`. Row downloads are quiet secondary icon buttons (lime is kept for the
// one primary action and the selection; this page has neither), and the whole row is their click target.
// Words (DECISIONS §1): on screen the object is a "site". The server's group id, its titles and the file names still
// say "patch": ids and file names stay as they are, visible titles and notes say "site".
import { useId, useRef, type ReactNode } from 'react';
import { motion, useInView } from 'motion/react';
import { Download, FileText } from 'lucide-react';
import { buttonVariants } from '@/components/ui/button';
import { EmptyState, ErrorState, LoadingState } from '@/components/States';
import { Sketch, type SketchName } from '@/components/sketch';
import { FinePrint, PRINT_SHOW, REVEAL, VIEWPORT } from '@/components/validation/PageShell';
import { formatBytes, useDownloads, type DownloadItem } from '@/components/validation/pagesApi';
import { cn } from '@/lib/utils';

/** Server group id → section title and sketch, in page order. */
const GROUPS: { id: string; title: string; icon?: SketchName }[] = [
  { id: 'Loss patches', title: 'Loss sites', icon: 'patch' },
  { id: 'Rasters', title: 'Rasters, 10 m', icon: 'pixels' },
  { id: 'Tables', title: 'Tables', icon: 'layers' },
  { id: 'Validation', title: 'Validation', icon: 'target' },
  { id: 'Reports', title: 'Reports and notebook', icon: 'code' },
];
const KNOWN = new Set(GROUPS.map((g) => g.id));

/** Files a browser can show: they also get an "open in a new tab" button. */
const DOC = new Set(['MD', 'JSON', 'CSV']);

/** "patch(es)" → "site(s)" in visible text (DECISIONS §1); paths and file names keep their words. */
const onScreen = (s: string) =>
  s.replace(/\b([Pp])atch(es)?\b/g, (_m, p: string, es?: string) => `${p === 'P' ? 'S' : 's'}ite${es ? 's' : ''}`);

/**
 * The row's name. The forest masks arrive titled by file stem ("Forest mask forest_2018_bostanlyk_10m"), so they
 * are named like their neighbours instead ("Forest mask 2018, Bostanlyk"); every other title is the server's.
 */
function rowTitle(r: DownloadItem): string {
  const m = /^forest_(\d{4})_([a-z]+)_10m\.tif$/i.exec(r.name);
  if (m && r.title.startsWith('Forest mask')) {
    const [, year, place = ''] = m;
    return `Forest mask ${year}, ${place.charAt(0).toUpperCase()}${place.slice(1)}`;
  }
  return onScreen(r.title);
}

const chip = (format: string) => (format === 'GEOJSON' ? 'JSON' : format === 'IPYNB' ? 'NB' : format);
const size = (r: DownloadItem) => `${r.approx ? '≈ ' : ''}${formatBytes(r.bytes)}`;

export default function DataPage() {
  const q = useDownloads();
  const items = q.data?.items ?? [];
  const total = items.reduce((s, x) => s + (x.bytes || 0), 0);
  const sections = [
    ...GROUPS.map((g) => ({ ...g, rows: items.filter((x) => x.group === g.id) })),
    { id: 'other', title: 'Other files', icon: undefined, rows: items.filter((x) => !KNOWN.has(x.group)) },
  ].filter((g) => g.rows.length > 0);
  return (
    // `relative`: absolutely positioned bits inside stay in this scroller instead of stretching the screen
    <div className="relative h-full overflow-y-auto">
      {/* PageShell's column (Validation, About): content max 1200 px, left-aligned at the page gutter (not centred),
          so the H1 sits where the map's H1 sits */}
      <div className="w-full max-w-[1248px] px-6 pt-4 pb-16 max-lg:px-4 2xl:max-w-[1264px] 2xl:px-8 2xl:pt-6">
        <motion.header
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={REVEAL}
          className={cn('flex min-w-0 items-center justify-between gap-8', PRINT_SHOW)}
        >
          <div className="min-w-0">
            <p className="flex h-9 items-center text-small text-ink-3">Data</p>
            <h1 className="mt-1 text-display text-balance text-ink">Download the data</h1>
            <p className="mt-3 max-w-[72ch] text-lead text-ink-2">
              {q.data ? (
                <>
                  Every file behind the map: <span className="tabular-nums">{items.length}</span> files,{' '}
                  <span className="tabular-nums">{formatBytes(total)}</span> in all. Reuse them freely with credit.
                </>
              ) : (
                'Every file behind the map, free to reuse with credit.'
              )}
            </p>
          </div>
          <Sketch name="export" size={96} className="shrink-0 max-md:hidden" />
        </motion.header>

        <div className="mt-8 flex flex-col gap-12">
          {q.isError && !q.data ? (
            <ErrorState title="Couldn't load the file list" error={q.error} onRetry={() => void q.refetch()} />
          ) : !q.data ? (
            <LoadingState rows={8} label="Loading the file list" />
          ) : (
            <>
              {sections.length ? (
                sections.map((g, i) => (
                  <Section key={g.id} title={g.title} icon={g.icon} order={i}>
                    <FileList rows={g.rows} />
                  </Section>
                ))
              ) : (
                <EmptyState title="No files in this build" reason="The server lists no result files yet." />
              )}
              <Section title="Your own area" order={sections.length}>
                <p className="max-w-[72ch] border-t-2 border-ink pt-4 text-lead text-ink-2">
                  On the{' '}
                  <a href="#/map" className="font-semibold text-forest underline-offset-2 hover:underline">
                    map
                  </a>
                  , pick a district or draw an area and a period, then export: the sites inside it as GeoJSON, CSV and
                  Shapefile in one zip.
                </p>
              </Section>
            </>
          )}
        </div>

        {q.data?.licence_note ? (
          <footer className="mt-12 border-t border-line pt-6">
            <FinePrint lead="Licences">{q.data.licence_note}</FinePrint>
          </footer>
        ) : null}
      </div>
    </div>
  );
}

/** A table section: the 48 px sketch inline left of a sentence-case `heading`, then the content. */
function Section({ title, icon, order, children }: { title: string; icon?: SketchName; order: number; children: ReactNode }) {
  const id = useId();
  return (
    <motion.section
      aria-labelledby={id}
      initial={{ opacity: 0, y: 8 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={VIEWPORT}
      transition={{ ...REVEAL, delay: Math.min(order, 3) * 0.03 }}
      className={cn('min-w-0', PRINT_SHOW)}
    >
      <div className="flex min-h-12 items-center gap-3">
        {icon ? <Sketch name={icon} size={48} className="shrink-0" /> : null}
        <h2 id={id} className="text-heading text-ink">
          {title}
        </h2>
      </div>
      <div className="mt-3">{children}</div>
    </motion.section>
  );
}

function FileList({ rows }: { rows: DownloadItem[] }) {
  const ref = useRef<HTMLUListElement>(null);
  const inView = useInView(ref, VIEWPORT);
  return (
    <ul ref={ref} className="min-w-0 border-t-2 border-ink">
      {rows.map((r, i) => {
        const title = rowTitle(r);
        const note = r.note ? onScreen(r.note) : '';
        return (
          <motion.li
            key={r.id}
            initial={{ opacity: 0, y: 8 }}
            animate={inView ? { opacity: 1, y: 0 } : undefined}
            transition={{ ...REVEAL, delay: Math.min(i, 5) * 0.03 }}
            className={cn(
              'group relative flex min-w-0 items-center gap-4 border-b border-line px-2 py-3 transition-colors duration-(--duration-hover) hover:bg-surface-2/60 has-[a:focus-visible]:bg-surface-2/60',
              PRINT_SHOW,
            )}
          >
            <span className="num grid h-8 w-14 shrink-0 place-items-center rounded-md bg-surface-2 text-small font-semibold text-forest">
              {chip(r.format)}
            </span>
            {/* nothing here is cut off: a long note wraps to a second line instead of ending in "…" */}
            <div className="min-w-0 flex-1">
              <p className="text-body font-semibold text-ink">{title}</p>
              <p className="mt-0.5 text-small text-ink-3 [overflow-wrap:anywhere]">
                <span className="sm:hidden">
                  <span className="num">{size(r)}</span> · {r.licence}
                </span>
                <span className="max-sm:hidden">
                  <span className="num text-caption">{r.path}</span>
                  {note ? ` · ${note}` : null}
                </span>
              </p>
            </div>
            <span className="num w-20 shrink-0 text-right text-small text-ink-2 max-sm:hidden">{size(r)}</span>
            <span className="w-44 shrink-0 text-small text-ink-3 max-lg:hidden">{r.licence}</span>
            {DOC.has(r.format) ? (
              <a
                href={`${r.url}?inline=1`}
                target="_blank"
                rel="noreferrer"
                aria-label={`Open ${title} in a new tab`}
                title="Open in a new tab"
                // above the row's stretched download target
                className={cn(buttonVariants({ variant: 'ghost', size: 'icon' }), 'relative z-10 max-sm:hidden')}
              >
                <FileText className="size-4" aria-hidden />
              </a>
            ) : (
              <span aria-hidden className="size-9 shrink-0 max-sm:hidden" />
            )}
            {/* The whole row is the download target (stretched ::after); the button is its visible handle. No press
                scale here: a transform would make the button the ::after's containing block mid-click, the overlay
                would shrink under the pointer and a click that started on the row text would never land. */}
            <a
              href={r.url}
              download={r.name}
              aria-label={`Download ${title}`}
              className={cn(
                buttonVariants({ variant: 'secondary', size: 'icon' }),
                "active:scale-100 group-hover:bg-surface-2 after:absolute after:inset-0 after:content-['']",
              )}
            >
              <Download className="size-4" aria-hidden />
            </a>
          </motion.li>
        );
      })}
    </ul>
  );
}
