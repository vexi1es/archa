// The three states every block has (brief §3.6): loading, empty with a reason, error with Retry.
// Deck look: soft sage skeleton lines; "empty" is a sage panel, optionally with a hand-drawn sketch;
// "error" names what failed, says why, and offers one clear Retry. Empty and error fade in and rise a little.
import { useEffect, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { CircleAlert, RotateCw } from 'lucide-react';
import { errorMessage, plainError } from '@/api/client';
import { Sketch, type SketchName } from '@/components/sketch';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { DUR, EASE_OUT } from '@/lib/motion';
import { cn } from '@/lib/utils';

/** Skeleton line widths in %, repeating: the lines read like text and never shrink to a stub. */
const WIDTHS = [92, 74, 86, 60, 80, 68, 90, 56] as const;

const APPEAR = {
  initial: { opacity: 0, y: 6 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: DUR.panel, ease: EASE_OUT },
} as const;

export function LoadingState({
  label = 'Loading',
  rows = 3,
  className,
}: {
  label?: string;
  rows?: number;
  className?: string;
}) {
  return (
    <div role="status" aria-live="polite" className={cn('flex flex-col gap-3 py-2.5', className)}>
      <span className="sr-only">{label}</span>
      {Array.from({ length: Math.max(1, rows) }, (_, i) => (
        <Skeleton
          key={i}
          className="h-3.5 rounded-full bg-sage-2/80"
          // a slow wave down the lines instead of all of them blinking together
          style={{ width: `${WIDTHS[i % WIDTHS.length]}%`, animationDelay: `${i * 110}ms` }}
        />
      ))}
    </div>
  );
}

export function EmptyState({
  title,
  reason,
  action,
  sketch,
  className,
}: {
  title: string;
  /** why it is empty, e.g. "No loss patches in 2019–2020 for this area" */
  reason?: ReactNode;
  action?: ReactNode;
  /** optional hand-drawn picture from the deck next to the text, e.g. "snow" when clouds hid the ground */
  sketch?: SketchName;
  className?: string;
}) {
  return (
    <div className={cn('py-2.5', className)}>
      <motion.div {...APPEAR} className="flex max-w-[34rem] items-start gap-3.5 rounded-2xl bg-sage/75 px-4 py-3.5">
        {sketch ? <Sketch name={sketch} size={44} className="-my-0.5" /> : null}
        <div className="min-w-0 flex-1">
          <p className="text-[13.5px] leading-5 font-bold text-ink">{title}</p>
          {reason ? <p className="mt-0.5 text-[13px] leading-5 text-ink-2">{reason}</p> : null}
          {action ? <div className="pt-3">{action}</div> : null}
        </div>
      </motion.div>
    </div>
  );
}

export function ErrorState({
  error,
  onRetry,
  title = "Couldn't load this",
  className,
}: {
  error: unknown;
  onRetry?: () => void;
  title?: string;
  className?: string;
}) {
  // People read a plain sentence; the technical text goes to the console and the tooltip.
  useEffect(() => {
    if (error) console.warn('[archa]', errorMessage(error));
  }, [error]);
  return (
    <div role="alert" className={cn('py-2.5', className)}>
      <motion.div {...APPEAR} className="flex items-start gap-3">
        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-destructive/10 text-destructive" aria-hidden>
          <CircleAlert className="size-4" strokeWidth={2.25} />
        </span>
        <div className="min-w-0 flex-1 pt-0.5">
          <p className="text-[13.5px] leading-5 font-bold text-ink">{title}</p>
          <p className="mt-0.5 max-w-full text-[13px] leading-5 break-words text-ink-2" title={errorMessage(error)}>
            {plainError(error)}
          </p>
          {onRetry ? (
            <Button
              variant="outline"
              size="sm"
              onClick={onRetry}
              className="mt-3 h-8 rounded-full border-ink/20 bg-paper px-3.5 text-[13px] font-bold text-ink duration-(--duration-hover) hover:border-ink/30 hover:bg-sage active:scale-[0.98]"
            >
              <RotateCw aria-hidden />
              Retry
            </Button>
          ) : null}
        </div>
      </motion.div>
    </div>
  );
}
