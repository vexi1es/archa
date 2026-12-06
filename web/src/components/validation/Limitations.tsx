// "What can still fool it" (deck slide 08), critic CR-11: the caveats in plain sentences on top (the team's
// wording, derived from the run's lines in ValidationPage `limits()`); the run's full list under a collapsed
// "Technical notes for reviewers", cleaned for reading: a Python dict like {'no': 7, 'unclear': 1} reads
// "7 no, 1 unclear", JSON field names read as words, "95 %" reads "95%".
// The labelled points behind every number (labels CSV) as a download card.
import { ChevronRight, Download } from 'lucide-react';
import { EmptyState } from '@/components/States';
import { Sketch } from '@/components/sketch';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { safeHref } from './metric';
import { TYPE } from './PageShell';

/** A server line made readable: no dicts, no field names. The wording and the numbers stay the run's. */
export function cleanNote(s: string): string {
  return s
    .replace(/\{([^{}]*)\}/g, (whole, body: string) => {
      const parts = [...body.matchAll(/'([^']+)'\s*:\s*(-?[\d.]+)/g)].map((m) => `${m[2]} ${m[1].replace(/_/g, ' ')}`);
      return parts.length ? parts.join(', ') : whole;
    })
    .replace(/\bn_too_small\b/g, 'too few points yet')
    .replace(/\bnot_measured\b/g, 'not measured')
    .replace(/\brecall\.floor\b/g, 'The recall floor')
    .replace(/\bcounts\.sample holds\b/g, 'The sample counts hold')
    .replace(/\bcounts\.sample\b/g, 'the sample counts')
    .replace(/\breported under agreement\b/g, 'reported in the AI reviewer section')
    .replace(/\b([a-z]+(?:_[a-z0-9]+)+)\b/g, (w) => w.replace(/_/g, ' '))
    .replace(/(\d) %/g, '$1%');
}

/**
 * `items`: the caveats in plain sentences (ValidationPage `limits()`, the team's wording), shown as a list;
 * `notes`: the run's own lines, for reviewers, collapsed and cleaned (`cleanNote`).
 */
export function Limitations({ items, notes = [] }: { items: string[]; notes?: string[] }) {
  const clean = (xs: string[]) => xs.filter((s): s is string => typeof s === 'string' && s.trim().length > 0).map((s) => s.trim());
  const plain = clean(items);
  const lines = clean(notes);
  if (!plain.length && !lines.length) return <EmptyState title="No limitations listed" reason="This run reports none." />;

  return (
    <div className="min-w-0 rounded-3xl border border-ink/10 bg-paper p-5 2xl:p-6">
      {plain.length ? (
        <ul className="flex flex-col gap-3">
          {plain.map((t) => (
            <li key={t} className={cn('flex min-w-0 gap-3 text-ink', TYPE.body)}>
              <span aria-hidden className="mt-[7px] size-1.5 shrink-0 rounded-full bg-forest" />
              <span className="min-w-0">{t}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {lines.length ? (
      <details className={cn('group', plain.length && 'mt-5 border-t border-ink/10 pt-4')}>
        <summary
          className={cn(
            'flex min-h-8 cursor-pointer list-none items-center gap-1.5 rounded-sm font-semibold text-ink-2 hover:text-ink [&::-webkit-details-marker]:hidden',
            TYPE.small,
          )}
        >
          <ChevronRight aria-hidden className="size-4 transition-transform duration-(--duration-hover) group-open:rotate-90" />
          Technical notes for reviewers ({lines.length})
        </summary>
        <ul className="mt-3 grid gap-x-10 gap-y-3 lg:@3xl:grid-cols-2">
          {lines.map((s, i) => (
            <li key={i} className={cn('min-w-0 break-words text-ink-2', TYPE.small)}>
              {cleanNote(s)}
            </li>
          ))}
        </ul>
      </details>
      ) : null}
    </div>
  );
}

/** The labels CSV the numbers come from; a quiet line when the run does not publish it. */
export function LabelsDownload({ labelsCsv }: { labelsCsv: string | null | undefined }) {
  const href = safeHref(labelsCsv);
  return (
    <div className="flex h-full min-w-0 flex-col gap-6 rounded-3xl bg-sage p-6 sm:p-7">
      <div className="flex min-w-0 items-center gap-5">
        <Sketch name="export" size={88} className="size-[72px] 2xl:size-[88px]" />
        <div className="min-w-0">
          <p className="caps text-forest">Labels</p>
          <p className="mt-1.5 text-[20px] leading-snug font-extrabold tracking-[-0.01em] text-ink 2xl:text-[22px]">
            The labelled points
          </p>
          <p className="mt-1 text-[15px] leading-relaxed text-ink-2">Behind every number on this page.</p>
        </div>
      </div>
      <div className="mt-auto">
        {href ? (
          <Button
            asChild
            className="h-10 rounded-full px-5 text-[14px] font-semibold transition-[background-color,transform] duration-(--duration-hover) hover:-translate-y-px"
          >
            <a href={href} download>
              <Download aria-hidden />
              Download labels (CSV)
            </a>
          </Button>
        ) : (
          <p className="text-sm text-ink-3">Labels CSV: not published for this run.</p>
        )}
      </div>
    </div>
  );
}
