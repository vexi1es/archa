// The three states every block has (brief §3.6, audit/v2 SPEC §2.8): loading, empty with a reason, error with Retry.
// One frame for all three: <StateFrame kind="loading" | "empty" | "error">. It takes the height the caller gives it
// (className="min-h-[…]"), so a block keeps the size of the content it stands in for and nothing jumps.
//   loading  skeleton lines in surface-3 that pulse 1 → 0.6 over 1.2 s and appear only after 300 ms, so fast
//            answers never flash a skeleton; static under reduced motion. No spinner.
//   empty    64 px deck sketch, the reason as a text-body semibold title, a text-small ink-3 hint, an optional
//            action (<Button variant="secondary" size="sm">), inside the deck's dashed frame.
//   error    CloudOff 20 in danger, a plain sentence, secondary sm "Retry". Technical text only in the title
//            attribute and the console. Never show zeros on error.
// LoadingState / EmptyState / ErrorState stay as thin wrappers for existing callers.
// plainError(e) (the sentence for people) is re-exported here so every area takes it from one place.
import { useEffect, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { CloudOff, RotateCw } from 'lucide-react';
import { errorMessage, plainError } from '@/api/client';
import { Sketch, type SketchName } from '@/components/sketch';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { DUR, EASE_OUT } from '@/lib/motion';
import { cn } from '@/lib/utils';

export { plainError };

/** Skeleton line widths in %, repeating: the lines read like text and never shrink to a stub. */
const WIDTHS = [92, 74, 86, 60, 80, 68, 90, 56] as const;

/** Empty and error fade in (panel, 180 ms) with a 4 px rise; MotionConfig drops the rise under reduced motion. */
const APPEAR = {
  initial: { opacity: 0, y: 4 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: DUR.panel, ease: EASE_OUT },
} as const;

type FrameCommon = { className?: string };
export type StateFrameProps =
  | (FrameCommon & {
      kind: 'loading';
      /** read by screen readers, e.g. "Loading the sites" */
      label?: string;
      /** skeleton lines */
      rows?: number;
    })
  | (FrameCommon & {
      kind: 'empty';
      /** the reason, as a title: "No loss patches in 2019–2020 for this area" */
      title: string;
      /** one quiet line under it */
      hint?: ReactNode;
      /** optional <Button variant="secondary" size="sm"> */
      action?: ReactNode;
      /** deck sketch; default "presumed" (use "map" for map areas); null hides it */
      sketch?: SketchName | null;
      /** 64 by default (SPEC sizes 32 / 48 / 64 / 96) */
      sketchSize?: 32 | 48 | 64 | 96;
    })
  | (FrameCommon & {
      kind: 'error';
      error: unknown;
      /** a plain sentence: "Couldn't load the causes" */
      title?: string;
      onRetry?: () => void;
    });

export function StateFrame(props: StateFrameProps) {
  if (props.kind === 'loading') {
    const { label = 'Loading', rows = 3, className } = props;
    return (
      <div role="status" aria-live="polite" className={cn('flex flex-col gap-3 py-3', className)}>
        <span className="sr-only">{label}</span>
        <div aria-hidden className="flex animate-appear-late flex-col gap-3">
          {Array.from({ length: Math.max(1, rows) }, (_, i) => (
            <Skeleton
              key={i}
              className="h-3 rounded-full"
              // a slow wave down the lines instead of all of them blinking together
              style={{ width: `${WIDTHS[i % WIDTHS.length]}%`, animationDelay: `${i * 110}ms` }}
            />
          ))}
        </div>
      </div>
    );
  }
  if (props.kind === 'empty') {
    const { title, hint, action, sketch = 'presumed', sketchSize = 64, className } = props;
    return (
      <div className={cn('py-3', className)}>
        <motion.div
          {...APPEAR}
          className="flex max-w-[34rem] items-center gap-4 rounded-xl border-[1.5px] border-dashed border-line-strong px-4 py-3"
        >
          {sketch ? <Sketch name={sketch} size={sketchSize} /> : null}
          <div className="min-w-0 flex-1">
            <p className="text-body font-semibold text-ink">{title}</p>
            {hint ? <p className="mt-1 text-small text-ink-3">{hint}</p> : null}
            {action ? <div className="mt-3">{action}</div> : null}
          </div>
        </motion.div>
      </div>
    );
  }
  return <ErrorBody {...props} />;
}

function ErrorBody({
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
    <div role="alert" className={cn('py-3', className)}>
      <motion.div {...APPEAR} className="flex items-start gap-3">
        <CloudOff className="mt-0.5 size-5 shrink-0 text-danger" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-body font-semibold text-ink">{title}</p>
          <p className="mt-1 max-w-full text-small break-words text-ink-3" title={errorMessage(error)}>
            {plainError(error)}
          </p>
          {onRetry ? (
            <Button variant="secondary" size="sm" onClick={onRetry} className="mt-3">
              <RotateCw aria-hidden />
              Retry
            </Button>
          ) : null}
        </div>
      </motion.div>
    </div>
  );
}

/** Skeleton lines for a block that is loading (wrapper of StateFrame kind="loading"). */
export function LoadingState({
  label = 'Loading',
  rows = 3,
  className,
}: {
  label?: string;
  rows?: number;
  className?: string;
}) {
  return <StateFrame kind="loading" label={label} rows={rows} className={className} />;
}

/** Empty with a reason (wrapper of StateFrame kind="empty"; no sketch unless one is given). */
export function EmptyState({
  title,
  reason,
  action,
  sketch,
  className,
}: {
  title: string;
  /** why it is empty, e.g. "No loss sites in 2019–2020 for this area" */
  reason?: ReactNode;
  action?: ReactNode;
  /** optional hand-drawn picture from the deck next to the text, e.g. "snow" when clouds hid the ground */
  sketch?: SketchName;
  className?: string;
}) {
  return (
    <StateFrame
      kind="empty"
      title={title}
      hint={reason}
      action={action}
      sketch={sketch ?? null}
      sketchSize={48}
      className={className}
    />
  );
}

/** Error with a plain sentence and Retry (wrapper of StateFrame kind="error"). */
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
  return <StateFrame kind="error" error={error} onRetry={onRetry} title={title} className={className} />;
}
