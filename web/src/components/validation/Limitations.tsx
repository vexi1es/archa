// Limitations as the run reports them, as numbered sage cards (deck slide 08, "What can still fool it"),
// and the labelled points behind every number (labels CSV) as a download card next to the command.
import { motion } from 'motion/react';
import { Download } from 'lucide-react';
import { EmptyState } from '@/components/States';
import { Sketch } from '@/components/sketch';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { safeHref } from './metric';
import { PRINT_SHOW, REVEAL, VIEWPORT } from './PageShell';

export function Limitations({ items }: { items: string[] }) {
  const lines = items.filter((s): s is string => typeof s === 'string' && s.trim().length > 0);
  if (!lines.length) return <EmptyState title="No limitations listed" reason="This run reports none." />;

  return (
    <ol className="grid gap-4 lg:@3xl:grid-cols-2 lg:@6xl:grid-cols-3 2xl:gap-5">
      {lines.map((s, i) => (
        <motion.li
          key={i}
          initial={{ opacity: 0, y: 8 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={VIEWPORT}
          transition={{ ...REVEAL, delay: (i % 3) * 0.05 }}
          className={cn('flex min-w-0 flex-col gap-3 rounded-2xl bg-sage px-6 pt-5 pb-6', PRINT_SHOW)}
        >
          <span aria-hidden className="num text-[13px] leading-5 font-semibold text-forest">
            {String(i + 1).padStart(2, '0')}
          </span>
          <p className="text-[15px] leading-relaxed text-ink 2xl:text-base">{s.trim()}</p>
        </motion.li>
      ))}
    </ol>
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
