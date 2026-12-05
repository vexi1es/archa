// Layout shared by the text screens (Validation, About), in the pitch-deck slide grammar: a kicker in tracked
// Deep Forest caps ("01 / LOSS DETECTION"), a big bold title, generous margins, and fine print at the bottom
// above a hairline. Sections rise in once as they scroll into view. A per-block error boundary lets one bad
// block show its own error with Retry instead of blanking the screen (brief §3.6).
import { Component, useId, type ErrorInfo, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { ErrorState } from '@/components/States';
import { DUR, EASE_OUT } from '@/lib/motion';
import { cn } from '@/lib/utils';

/** One calm rise for everything that reveals on scroll: twice the panel time, well under half a second. */
export const REVEAL = { duration: DUR.panel * 2, ease: EASE_OUT } as const;
/** Reveal once, a little before the block reaches the bottom edge. */
export const VIEWPORT = { once: true, margin: '0px 0px -8% 0px' } as const;
/** Printing never runs the reveal, so printed pages show everything. */
export const PRINT_SHOW = 'print:opacity-100! print:transform-none!';

/** "01 / Loss detection" in tracked caps. The index is a number, so it is set in mono. */
export function Kicker({ index, children, className }: { index?: number; children: ReactNode; className?: string }) {
  return (
    <p className={cn('caps text-forest', className)}>
      {index !== undefined ? (
        <>
          <span className="num">{String(index).padStart(2, '0')}</span>
          {' / '}
        </>
      ) : null}
      {children}
    </p>
  );
}

export function PageShell({
  kicker,
  title,
  lead,
  headerExtra,
  aside,
  finePrint,
  children,
}: {
  /** tracked caps above the title, e.g. "Validation" */
  kicker?: string;
  title: string;
  lead?: ReactNode;
  /** more of the header under the lead, in the same column */
  headerExtra?: ReactNode;
  /** a picture to the right of the header, on wide screens only */
  aside?: ReactNode;
  /** the page's fine print, under a hairline at the bottom (use <FinePrint>) */
  finePrint?: ReactNode;
  children: ReactNode;
}) {
  return (
    // `relative`: absolutely positioned bits inside (sr-only captions and labels) stay in this scroller,
    // instead of stretching the screen container around it into a second scrollbar.
    <div className="relative h-full overflow-y-auto">
      <div className="@container mx-auto w-full max-w-[1256px] px-5 pt-10 pb-16 sm:px-10 sm:pt-12 lg:pt-14 xl:px-12 2xl:pt-16">
        <header
          className={cn(
            'grid gap-10',
            aside && 'lg:@4xl:grid-cols-[minmax(0,1fr)_minmax(0,auto)] lg:@4xl:items-center lg:@4xl:gap-14',
          )}
        >
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, ease: EASE_OUT, delay: aside ? 0.07 : 0 }}
            className={cn('min-w-0', PRINT_SHOW)}
          >
            {kicker ? (
              <p className="text-[12px] leading-5 font-extrabold tracking-[0.14em] text-forest uppercase 2xl:text-[13px]">
                {kicker}
              </p>
            ) : null}
            <h1 className="mt-3 text-[34px] leading-[1.06] font-extrabold tracking-[-0.03em] text-balance text-ink sm:text-[44px] 2xl:text-[54px]">
              {title}
            </h1>
            {lead ? (
              <div className="mt-5 max-w-[60ch] text-[17px] leading-relaxed text-ink-2 2xl:text-lg">{lead}</div>
            ) : null}
            {headerExtra}
          </motion.div>
          {aside ? (
            // the page's one leader: the hero sketch rises first, the title follows 70 ms later
            <motion.div
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, ease: EASE_OUT }}
              className={cn('hidden min-w-0 lg:@4xl:block', PRINT_SHOW)}
            >
              {aside}
            </motion.div>
          ) : null}
        </header>

        <div className="mt-14 flex flex-col gap-20 lg:mt-16 2xl:gap-24">{children}</div>

        {finePrint ? <footer className="mt-20 border-t border-ink/10 pt-6 2xl:mt-24">{finePrint}</footer> : null}
      </div>
    </div>
  );
}

export function PageSection({
  title,
  kicker,
  index,
  note,
  aside,
  order = 0,
  children,
  className,
}: {
  title: string;
  /** tracked caps above the title; with `index` it reads "01 / Kicker" */
  kicker?: string;
  index?: number;
  /** one line under the heading, only when it carries a fact */
  note?: ReactNode;
  /** a small sketch to the right of the heading on wide screens */
  aside?: ReactNode;
  /** position on the page: a small extra delay when several sections are in view at once */
  order?: number;
  children: ReactNode;
  className?: string;
}) {
  const id = useId();
  return (
    <motion.section
      aria-labelledby={id}
      initial={{ opacity: 0, y: 10 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={VIEWPORT}
      transition={{ ...REVEAL, delay: Math.min(order, 3) * 0.04 }}
      className={cn('min-w-0', PRINT_SHOW, className)}
    >
      <div className="flex items-end justify-between gap-8">
        <div className="min-w-0">
          {kicker ? <Kicker index={index}>{kicker}</Kicker> : null}
          <h2
            id={id}
            className={cn(
              'text-[26px] leading-[1.15] font-extrabold tracking-[-0.02em] text-balance text-ink sm:text-[30px] 2xl:text-[34px]',
              kicker && 'mt-2.5',
            )}
          >
            {title}
          </h2>
          {note ? (
            <p className="mt-2.5 max-w-[72ch] text-[15px] leading-relaxed text-ink-3 2xl:text-base">{note}</p>
          ) : null}
        </div>
        {aside ? <div className="shrink-0 max-lg:hidden">{aside}</div> : null}
      </div>
      <div className="mt-8">{children}</div>
    </motion.section>
  );
}

/** A block that rises in once when it scrolls into view. */
export function Reveal({
  children,
  className,
  delay = 0,
}: {
  children: ReactNode;
  className?: string;
  delay?: number;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={VIEWPORT}
      transition={{ ...REVEAL, delay }}
      className={cn(PRINT_SHOW, className)}
    >
      {children}
    </motion.div>
  );
}

/** Content swapping in for a skeleton fades in instead of popping. */
export function FadeIn({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: DUR.panel, ease: EASE_OUT }}
      className={cn(PRINT_SHOW, className)}
    >
      {children}
    </motion.div>
  );
}

/** The deck's fine print: small quiet text with a bold lead ("Fine print: …"). */
export function FinePrint({ lead = 'Fine print', children }: { lead?: string; children: ReactNode }) {
  return (
    <p className="max-w-[120ch] text-[13px] leading-relaxed text-ink-3 2xl:text-sm">
      <strong className="font-bold text-ink">{lead}:</strong> {children}
    </p>
  );
}

interface BoundaryProps {
  /** what the block shows, for the error title: "Couldn't show {label}" */
  label: string;
  onRetry?: () => void;
  children: ReactNode;
}

export class BlockBoundary extends Component<BoundaryProps, { error: unknown; failed: boolean }> {
  state = { error: null as unknown, failed: false };

  static getDerivedStateFromError(error: unknown) {
    return { error, failed: true };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error(`[archa] ${this.props.label} failed to render`, error, info.componentStack);
  }

  private retry = () => {
    this.setState({ error: null, failed: false });
    this.props.onRetry?.();
  };

  render() {
    if (this.state.failed) {
      // the crash details are in the console (componentDidCatch); the block says it in plain words
      return <ErrorState title={`Couldn't show ${this.props.label}`} error={RENDER_ERROR} onRetry={this.retry} />;
    }
    return this.props.children;
  }
}

const RENDER_ERROR = new Error('Something broke while drawing it. Retry, or reload the page.');
