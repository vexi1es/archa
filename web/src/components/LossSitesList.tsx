// Loss sites (brief §3.1): the current selection sorted by priority, the ordering rule from meta above it.
// Never called "Alerts". Hovering a row lights its patch on the map; a click (or ↑/↓) flies the map there
// and opens the card; a click on the map selects the row and scrolls to it.
import { memo, useEffect, useMemo, useRef, type KeyboardEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { CircleHelp } from 'lucide-react';
import { useMeta } from '@/api/client';
import type { Level, PatchFeature } from '@/api/types';
import { OneLine } from '@/components/OneLine';
import { EmptyState, ErrorState, LoadingState } from '@/components/States';
import { Button } from '@/components/ui/button';
import { CAUSES, CONSTRUCTION, PRIORITY } from '@/lib/colors';
import { formatArea, formatInt } from '@/lib/format';
import { DUR, EASE_OUT, prefersReducedMotion } from '@/lib/motion';
import { emptyReason } from '@/lib/reasons';
import { DEFAULT_LOSS_YEARS, useSelection } from '@/lib/useSelection';
import { cn } from '@/lib/utils';
import { useUi } from '@/store/ui';

/** Rows rendered at once; the selected patch is always added when it is further down. */
const MAX_ROWS = 200;
const rowDomId = (id: string) => `site-${id}`;

export function LossSitesList() {
  const meta = useMeta();
  const sel = useSelection();
  const selectedId = useUi((s) => s.selectedId);
  const hoveredId = useUi((s) => s.hoveredId);
  const select = useUi((s) => s.select);
  const hover = useUi((s) => s.hover);
  const area = useUi((s) => s.area);
  const period = useUi((s) => s.period);
  const causes = useUi((s) => s.causes);
  const resetFilters = useUi((s) => s.resetFilters);
  const listRef = useRef<HTMLUListElement>(null);
  const years = meta.data?.years.loss ?? DEFAULT_LOSS_YEARS;

  const rows = useMemo(() => {
    const top = sel.features.slice(0, MAX_ROWS);
    if (selectedId && !top.some((f) => f.properties.id === selectedId)) {
      const f = sel.features.find((x) => x.properties.id === selectedId);
      if (f) top.push(f);
    }
    return top;
  }, [sel.features, selectedId]);

  // A filter change that drops the selected patch closes its card (the map no longer shows it).
  useEffect(() => {
    if (sel.isLoading || sel.error || !selectedId) return;
    if (!sel.features.some((f) => f.properties.id === selectedId)) select(null);
  }, [sel.features, sel.isLoading, sel.error, selectedId, select]);

  // Keep the selected row in view: now, and again once the card has slid up and the list got shorter.
  useEffect(() => {
    if (!selectedId) return;
    const run = () =>
      listRef.current
        ?.querySelector(`[data-id="${CSS.escape(selectedId)}"]`)
        ?.scrollIntoView({ block: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    const raf = requestAnimationFrame(run);
    const t = window.setTimeout(run, DUR.panel * 1000 + 60);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(t);
    };
  }, [selectedId]);

  const onKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    if (!rows.length) return;
    const i = selectedId ? rows.findIndex((f) => f.properties.id === selectedId) : -1;
    let next = -1;
    if (e.key === 'ArrowDown') next = Math.min(rows.length - 1, i + 1);
    else if (e.key === 'ArrowUp') next = i < 0 ? 0 : Math.max(0, i - 1);
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = rows.length - 1;
    if (next < 0 || next === i) return;
    e.preventDefault();
    select(rows[next].properties.id, 'list');
  };

  const total = sel.features.length;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 border-b px-4 pt-4 pb-3">
        <div className="flex items-baseline gap-2">
          <h2 id="sites-title" className="text-[15px] font-bold text-ivory">
            Loss sites
          </h2>
          {!sel.isLoading && !sel.error ? (
            <span className="num text-[13px] text-satellite">{formatInt(total)}</span>
          ) : null}
        </div>
        {meta.data?.priority_rule ? (
          <OneLine text={meta.data.priority_rule} className="mt-1 text-[12.5px] text-satellite" />
        ) : null}
      </div>

      {sel.error ? (
        <div className="px-4">
          <ErrorState error={sel.error} onRetry={sel.refetch} title="Loss sites didn't load" />
        </div>
      ) : sel.isLoading ? (
        <div className="px-4 pt-2">
          <LoadingState label="Loading loss sites" rows={6} />
        </div>
      ) : total === 0 ? (
        <div className="px-4">
          <EmptyState
            title="No loss sites"
            reason={emptyReason({ areaMissing: sel.areaMissing, area, period, causes })}
            action={
              <Button variant="outline" size="sm" onClick={() => resetFilters([...years])}>
                Reset filters
              </Button>
            }
          />
        </div>
      ) : (
        <motion.ul
          ref={listRef}
          layoutScroll
          role="listbox"
          tabIndex={0}
          aria-labelledby="sites-title"
          aria-activedescendant={selectedId ? rowDomId(selectedId) : undefined}
          onKeyDown={onKeyDown}
          onPointerLeave={() => hover(null)}
          className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain py-1 outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset"
        >
          <AnimatePresence initial={false} mode="popLayout">
            {rows.map((f) => (
              <SiteRow
                key={f.properties.id}
                f={f}
                selected={f.properties.id === selectedId}
                hovered={f.properties.id === hoveredId}
                onSelect={select}
                onHover={hover}
              />
            ))}
          </AnimatePresence>
          {total > MAX_ROWS ? (
            <li role="presentation" className="px-4 py-3 text-[12.5px] text-satellite">
              Top <span className="num">{formatInt(MAX_ROWS)}</span> of <span className="num">{formatInt(total)}</span>{' '}
              shown. Narrow the period or the area to see the rest.
            </li>
          ) : null}
        </motion.ul>
      )}
    </div>
  );
}

const SiteRow = memo(function SiteRow({
  f,
  selected,
  hovered,
  onSelect,
  onHover,
}: {
  f: PatchFeature;
  selected: boolean;
  hovered: boolean;
  onSelect: (id: string, source: 'list') => void;
  onHover: (id: string | null) => void;
}) {
  const p = f.properties;
  const cause = CAUSES[p.presumed_cause];
  const construction = p.cause_detail === 'construction';
  const Icon = construction ? CONSTRUCTION.icon : (cause?.icon ?? CircleHelp);
  const causeLabel = construction ? CONSTRUCTION.label : (cause?.label ?? p.presumed_cause);
  const place = p.protected_area ?? p.district;

  return (
    <motion.li
      layout="position"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: DUR.panel, ease: EASE_OUT }}
      id={rowDomId(p.id)}
      data-id={p.id}
      role="option"
      aria-selected={selected}
      onClick={() => onSelect(p.id, 'list')}
      onPointerEnter={() => onHover(p.id)}
      className={cn(
        'relative flex cursor-pointer items-center gap-3 px-4 py-2.5 transition-colors duration-(--duration-hover)',
        selected ? 'bg-raised' : hovered ? 'bg-ivory/[0.05]' : 'hover:bg-ivory/[0.05]',
      )}
    >
      {selected ? (
        <motion.span
          layoutId="site-selected"
          className="absolute inset-y-1.5 left-0 w-[3px] rounded-r-full bg-signal"
          transition={{ duration: DUR.panel, ease: EASE_OUT }}
        />
      ) : null}
      <PriorityBars level={p.priority_level} />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-baseline gap-3">
          <span className={cn('num line min-w-0 flex-1 text-[13.5px] font-semibold', selected ? 'text-signal' : 'text-ivory')}>
            {p.id}
          </span>
          <span className="num shrink-0 text-[13px] text-mist">{formatArea(p.area)}</span>
        </div>
        <div className="mt-0.5 flex min-w-0 items-center gap-2 text-[12.5px] text-satellite">
          <Icon className="size-3.5 shrink-0" style={{ color: cause?.color }} aria-hidden />
          <OneLine text={causeLabel} className="max-w-[55%] shrink text-mist" />
          <span className="num shrink-0 text-mist">{p.year}</span>
          <OneLine text={place} className="min-w-0 flex-1" />
        </div>
      </div>
    </motion.li>
  );
});

function PriorityBars({ level }: { level: Level }) {
  const n = PRIORITY[level]?.bars ?? 1;
  const fill = level === 'High' ? 'bg-signal' : level === 'Medium' ? 'bg-ivory' : 'bg-satellite';
  return (
    <span className="flex h-4 shrink-0 items-end gap-[2px]" role="img" aria-label={`${level} priority`}>
      {[1, 2, 3].map((i) => (
        <span key={i} className={cn('w-[3px] rounded-full', i <= n ? fill : 'bg-ivory/15')} style={{ height: 4 + i * 4 }} />
      ))}
    </span>
  );
}
