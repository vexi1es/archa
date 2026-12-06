// Layout shared by the text screens (Validation, About, Data), aligned with the map screen (SPEC §2.3): the same
// page gutter as the map (24 px, 32 px from 2xl), content max 1200 px and left-aligned at the gutter, so the H1 sits
// at the same x on every screen. Header: a quiet breadcrumb, the one H1 (`display`), a subline (`lead`) and, on the
// right, small art (≤ 96 px; About keeps its hero picture). Sections rise in once as they scroll into view. A
// per-block error boundary lets one bad block show its own error with Retry instead of blanking the screen (brief §3.6).
import { Component, useId, type ErrorInfo, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { ErrorState } from '@/components/States';
import { DUR, EASE_OUT } from '@/lib/motion';
import { cn } from '@/lib/utils';

/**
 * The type scale of SPEC §2.2 for these screens, in one place. The values are the spec's (size / line-height /
 * weight / tracking); once `index.css` defines the `text-display` … `text-stat` tokens, each entry maps 1:1 to one.
 */
export const TYPE = {
  display: 'text-[clamp(30px,calc(1.25vw+14px),38px)] leading-[1.2] font-extrabold tracking-[-0.025em]',
  heading: 'text-[24px] leading-8 font-extrabold tracking-[-0.02em]',
  title: 'text-[20px] leading-7 font-bold tracking-[-0.01em]',
  lead: 'text-[16px] leading-6 font-medium',
  body: 'text-[14px] leading-5 font-medium',
  small: 'text-[13px] leading-[18px] font-medium',
  caption: 'text-[12px] leading-4 font-medium tracking-[0.01em]',
  stat: 'num text-[44px] leading-[48px] font-semibold tracking-[-0.03em]',
} as const;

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
  crumb,
  kicker,
  title,
  lead,
  headerExtra,
  aside,
  finePrint,
  children,
}: {
  /** the breadcrumb above the H1, as on the map ("Validation", "About") */
  crumb?: string;
  /** older name of the breadcrumb; used when `crumb` is not given */
  kicker?: string;
  title: string;
  lead?: ReactNode;
  /** more of the header under the lead, in the same column */
  headerExtra?: ReactNode;
  /** art to the right of the header, on wide screens only (≤ 96 px; About's hero picture is the exception) */
  aside?: ReactNode;
  /** the page's fine print, under a hairline at the bottom (use <FinePrint>) */
  finePrint?: ReactNode;
  children: ReactNode;
}) {
  const where = crumb ?? kicker;
  return (
    // `relative`: absolutely positioned bits inside (sr-only captions and labels) stay in this scroller,
    // instead of stretching the screen container around it into a second scrollbar.
    <div className="relative h-full overflow-y-auto">
      <div className="@container w-full max-w-[1248px] px-6 pt-4 pb-16 max-lg:px-4 2xl:max-w-[1264px] 2xl:px-8 2xl:pt-6">
        <header
          className={cn(
            'grid gap-8',
            aside && 'lg:@4xl:grid-cols-[minmax(0,1fr)_auto] lg:@4xl:items-center lg:@4xl:gap-12',
          )}
        >
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: DUR.page, ease: EASE_OUT, delay: aside ? 0.07 : 0 }}
            className={cn('min-w-0', PRINT_SHOW)}
          >
            {where ? (
              <p className={cn('flex h-9 items-center text-ink-3', TYPE.small)}>{where}</p>
            ) : null}
            <h1 className={cn('text-balance text-ink', TYPE.display, where && 'mt-1')}>{title}</h1>
            {lead ? <div className={cn('mt-3 max-w-[72ch] text-ink-2', TYPE.lead)}>{lead}</div> : null}
            {headerExtra}
          </motion.div>
          {aside ? (
            // the page's one leader (team, round 5): the header art rises first, the title follows 70 ms later
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: DUR.page, ease: EASE_OUT }}
              className={cn('hidden min-w-0 lg:@4xl:block', PRINT_SHOW)}
            >
              {aside}
            </motion.div>
          ) : null}
        </header>

        <div className="mt-12 flex flex-col gap-16 2xl:mt-16 2xl:gap-20">{children}</div>

        {finePrint ? <footer className="mt-16 border-t border-ink/10 pt-6 2xl:mt-20">{finePrint}</footer> : null}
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
  /** small art (64 px) at the right end of the heading row, on wide screens */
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
      <div className="flex items-center justify-between gap-8">
        <div className="min-w-0">
          {kicker ? <Kicker index={index}>{kicker}</Kicker> : null}
          <h2 id={id} className={cn('text-balance text-ink', TYPE.heading, kicker && 'mt-3')}>
            {title}
          </h2>
          {note ? <p className={cn('mt-2 max-w-[72ch] text-ink-3', TYPE.body)}>{note}</p> : null}
        </div>
        {aside ? <div className="shrink-0 max-lg:hidden">{aside}</div> : null}
      </div>
      <div className="mt-6">{children}</div>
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
    <p className={cn('max-w-[120ch] text-ink-3', TYPE.small)}>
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
