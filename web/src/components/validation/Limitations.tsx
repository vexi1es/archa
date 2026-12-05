// Limitations as the run reports them, plus the labelled points behind every number (labels CSV).
import { Download } from 'lucide-react';
import { EmptyState } from '@/components/States';
import { Button } from '@/components/ui/button';
import { safeHref } from './metric';

export function Limitations({ items, labelsCsv }: { items: string[]; labelsCsv: string | null | undefined }) {
  const lines = items.filter((s): s is string => typeof s === 'string' && s.trim().length > 0);
  const href = safeHref(labelsCsv);

  return (
    <>
      {lines.length ? (
        <ul className="max-w-[72ch] list-disc space-y-2 pl-5 text-[15px] leading-relaxed text-ivory marker:text-satellite 2xl:text-base">
          {lines.map((s, i) => (
            <li key={i} className="pl-1">
              {s}
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title="No limitations listed" reason="This run reports none." />
      )}

      <div className="mt-6">
        {href ? (
          <Button asChild variant="outline" className="h-9 px-3.5">
            <a href={href} download>
              <Download aria-hidden />
              Download labels (CSV)
            </a>
          </Button>
        ) : (
          <p className="text-sm text-satellite">Labels CSV: not published for this run.</p>
        )}
      </div>
    </>
  );
}
