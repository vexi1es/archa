// The three states every block has (brief §3.6): loading, empty with a reason, error with Retry.
import type { ReactNode } from 'react';
import { CircleAlert, RotateCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { errorMessage } from '@/api/client';
import { cn } from '@/lib/utils';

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
    <div role="status" aria-live="polite" className={cn('flex flex-col gap-2.5 py-2', className)}>
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-4 rounded-md bg-ivory/[0.06]" style={{ width: `${92 - i * 17}%` }} />
      ))}
    </div>
  );
}

export function EmptyState({
  title,
  reason,
  action,
  className,
}: {
  title: string;
  /** why it is empty, e.g. "No loss patches in 2019–2020 for this area" */
  reason?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-col items-start gap-1.5 py-3', className)}>
      <p className="text-sm font-semibold text-ivory">{title}</p>
      {reason ? <p className="text-sm text-satellite">{reason}</p> : null}
      {action ? <div className="pt-1.5">{action}</div> : null}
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
  return (
    <div role="alert" className={cn('flex flex-col items-start gap-2 py-3', className)}>
      <p className="flex items-center gap-2 text-sm font-semibold text-ivory">
        <CircleAlert className="size-4 shrink-0 text-destructive" aria-hidden />
        {title}
      </p>
      <p className="max-w-full text-sm break-words text-satellite">{errorMessage(error)}</p>
      {onRetry ? (
        <Button variant="outline" size="sm" onClick={onRetry} className="mt-1">
          <RotateCw aria-hidden />
          Retry
        </Button>
      ) : null}
    </div>
  );
}
