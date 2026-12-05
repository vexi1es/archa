// The latest alerts check (results/alerts/latest.json via /api/alerts/latest), shown quietly on the map when the
// check has run; nothing at all otherwise (the server answers 204). Field names are read defensively: the file
// comes from the alerts branch and may grow.
import { useQuery } from '@tanstack/react-query';
import { BellDot } from 'lucide-react';
import { formatDate, formatInt } from '@/lib/format';
import { useView } from '@/map/viewStore';

type Alerts = Record<string, unknown> & { alerts?: unknown[] };

const pick = <T,>(o: Alerts, keys: string[], ok: (v: unknown) => v is T): T | null => {
  for (const k of keys) if (ok(o[k])) return o[k] as T;
  return null;
};
const isStr = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function AlertsChip() {
  const touring = useView((s) => s.touring);
  const q = useQuery({
    queryKey: ['alerts-latest'],
    queryFn: async () => {
      const r = await fetch('/api/alerts/latest');
      if (r.status === 204 || !r.ok) return null;
      return (await r.json()) as Alerts;
    },
    staleTime: 5 * 60_000,
    retry: false,
  });
  const a = q.data;
  if (!a || touring) return null;
  const when = pick(a, ['checked_at', 'run_at', 'date', 'generated_at', 'created_at'], isStr);
  const n = pick(a, ['n_alerts', 'count', 'n_new', 'new'], isNum) ?? (Array.isArray(a.alerts) ? a.alerts.length : null);
  const text = pick(a, ['summary', 'message', 'headline'], isStr);
  if (!when && n === null && !text) return null;
  const line = [
    when ? `Latest check ${formatDate(when.slice(0, 10)) || when}` : 'Latest check',
    n !== null ? `${formatInt(n)} new ${n === 1 ? 'change' : 'changes'} to look at` : null,
  ]
    .filter(Boolean)
    .join(': ');
  return (
    <div
      className="pointer-events-auto absolute top-[112px] left-3 z-10 flex h-8 max-w-[min(420px,calc(100%-5rem))] items-center gap-2 rounded-full border bg-paper/92 px-3 text-[12.5px] text-ink-2 shadow-[0_6px_18px_-10px_rgb(11_13_12/0.35)] backdrop-blur-md"
      title={text ?? line}
    >
      <BellDot className="size-3.5 shrink-0 text-forest" aria-hidden />
      <span className="line min-w-0">{line}</span>
    </div>
  );
}
