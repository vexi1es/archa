// Layout shared by the text screens (Validation, About): a centred column that scrolls inside <main>,
// sections with a calm entrance, and a per-block error boundary, so one bad block shows its own
// error with Retry instead of blanking the screen (brief §3.6).
import { Component, useId, type ErrorInfo, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { ErrorState } from '@/components/States';
import { DUR, EASE_OUT } from '@/lib/motion';
import { cn } from '@/lib/utils';

export function PageShell({ title, lead, children }: { title: string; lead?: ReactNode; children: ReactNode }) {
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-[1080px] px-5 pt-10 pb-24 sm:px-8 lg:pt-12">
        <motion.header
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: DUR.panel, ease: EASE_OUT }}
        >
          <h1 className="text-[2rem] leading-tight font-bold tracking-tight text-ivory">{title}</h1>
          {lead ? (
            <p className="mt-3 max-w-[66ch] text-base leading-relaxed text-satellite 2xl:text-[17px]">{lead}</p>
          ) : null}
        </motion.header>
        <div className="mt-10 flex flex-col gap-14 lg:mt-12">{children}</div>
      </div>
    </div>
  );
}

export function PageSection({
  title,
  note,
  order = 0,
  children,
  className,
}: {
  title: string;
  /** one line under the heading, only when it carries a fact */
  note?: ReactNode;
  /** position on the page, for the entrance stagger */
  order?: number;
  children: ReactNode;
  className?: string;
}) {
  const id = useId();
  return (
    <motion.section
      aria-labelledby={id}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: DUR.panel, ease: EASE_OUT, delay: order * 0.04 }}
      className={cn('min-w-0', className)}
    >
      <h2 id={id} className="text-xl font-bold tracking-tight text-ivory">
        {title}
      </h2>
      {note ? <p className="mt-1.5 text-sm text-satellite 2xl:text-[15px]">{note}</p> : null}
      <div className="mt-5">{children}</div>
    </motion.section>
  );
}

/** Content swapping in for a skeleton fades in instead of popping. */
export function FadeIn({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: DUR.panel, ease: EASE_OUT }}
      className={className}
    >
      {children}
    </motion.div>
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
      return <ErrorState title={`Couldn't show ${this.props.label}`} error={this.state.error} onRetry={this.retry} />;
    }
    return this.props.children;
  }
}
