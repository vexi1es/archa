// Loss sites (brief §3.1, deck "Check these first"): the current selection in inspection order, the ordering
// rule from meta above it. Never called "Alerts". Each row: a satellite thumbnail with the outline, the ID,
// area · year · presumed cause · place, and the priority as a badge.
// Hover (or ↑/↓) lights the patch on the map; a click (or Enter) flies there and opens its card.
import { createContext, memo, useContext, useEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useMeta } from '@/api/client';
import type { LayerInfo, Level, PatchFeature } from '@/api/types';
import { splitReasons } from '@/components/card/text';
import { OneLine } from '@/components/OneLine';
import { EmptyState, ErrorState, LoadingState } from '@/components/States';
import { Button } from '@/components/ui/button';
import { CAUSES, CAUSE_GROUPS, CONSTRUCTION } from '@/lib/colors';
import { formatArea, formatInt } from '@/lib/format';
import { DUR, EASE_EXIT, EASE_IN_OUT, EASE_OUT, exitDur, prefersReducedMotion, stagger } from '@/lib/motion';
import { emptyReason } from '@/lib/reasons';
import { DEFAULT_LOSS_YEARS, useSelection } from '@/lib/useSelection';
import { useView } from '@/map/viewStore';
import { cn } from '@/lib/utils';
import { defaultBasemap } from '@/map/layers';
import { useUi } from '@/store/ui';
import { PatchThumb } from './mapscreen/PatchThumb';

/** Rows rendered at once; the selected patch is always added when it is further down. */
const MAX_ROWS = 200;
/** Up to this many rows slide on a filter change; motion measures every layout row on each update. */
const SLIDE_ROWS = 40;
const rowDomId = (id: string) => `site-${id}`;

const ListRoot = createContext<RefObject<HTMLUListElement | null> | null>(null);

export function LossSitesList({ hidden = false }: { hidden?: boolean }) {
  const meta = useMeta();
  const selLive = useSelection();
  // while the years play, the list holds still (no 200-row re-render per year); it catches up when playback ends
  const playing = useView((s) => s.playing || s.tourPlaying);
  const held = useRef(selLive);
  if (!playing) held.current = selLive;
  const sel = held.current;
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
  /** keyboard cursor; also the last patch whose card was open, so "back" lands on it */
  const [activeId, setActiveId] = useState<string | null>(null);

  const thumbLayer: LayerInfo | null = useMemo(() => {
    const id = defaultBasemap(meta.data);
    return meta.data?.layers.find((l) => l.id === id) ?? null;
  }, [meta.data]);

  const rows = useMemo(() => {
    const top = sel.features.slice(0, MAX_ROWS);
    if (selectedId && !top.some((f) => f.properties.id === selectedId)) {
      const f = sel.features.find((x) => x.properties.id === selectedId);
      if (f) top.push(f);
    }
    return top;
  }, [sel.features, selectedId]);
  const rank = useMemo(() => new Map(sel.features.map((f, i) => [f.properties.id, i + 1])), [sel.features]);

  // Rows cascade in only on the list's first show; after that, a filter change moves them together.
  const [settled, setSettled] = useState(false);
  const hasRows = rows.length > 0;
  useEffect(() => {
    if (!hasRows || settled) return;
    const t = window.setTimeout(() => setSettled(true), 400);
    return () => window.clearTimeout(t);
  }, [hasRows, settled]);

  // A new filter shows the new ranking from the top. While the card is open, Back brings the opened row
  // into view instead (the effect below).
  const filterKey = `${period.from}-${period.to}|${causes.join(',')}|${area ? JSON.stringify(area) : ''}`;
  useEffect(() => {
    if (!hidden) listRef.current?.scrollTo({ top: 0 });
  }, [filterKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // A filter change that drops the selected patch closes its card (the map no longer shows it).
  useEffect(() => {
    if (sel.isLoading || sel.error || !selectedId) return;
    if (!sel.features.some((f) => f.properties.id === selectedId)) select(null);
  }, [sel.features, sel.isLoading, sel.error, selectedId, select]);

  // Remember the opened patch; when the list comes back, show that row.
  useEffect(() => {
    if (selectedId) setActiveId(selectedId);
  }, [selectedId]);
  useEffect(() => {
    if (hidden || !activeId) return;
    const t = window.setTimeout(() => {
      const row = listRef.current?.querySelector(`[data-id="${CSS.escape(activeId)}"]`);
      if (row) row.scrollIntoView({ block: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
      // a filter changed under the card and dropped that patch: show the new ranking from the top
      else listRef.current?.scrollTo({ top: 0 });
    }, DUR.panel * 1000);
    return () => window.clearTimeout(t);
  }, [hidden, activeId]);

  const moveTo = (id: string) => {
    setActiveId(id);
    hover(id);
    listRef.current?.querySelector(`[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    if (!rows.length) return;
    const i = activeId ? rows.findIndex((f) => f.properties.id === activeId) : -1;
    let next = -1;
    if (e.key === 'ArrowDown') next = Math.min(rows.length - 1, i + 1);
    else if (e.key === 'ArrowUp') next = i < 0 ? 0 : Math.max(0, i - 1);
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = rows.length - 1;
    else if ((e.key === 'Enter' || e.key === ' ') && i >= 0) {
      e.preventDefault();
      select(rows[i].properties.id, 'list');
      return;
    }
    if (next < 0 || next === i) return;
    e.preventDefault();
    moveTo(rows[next].properties.id);
  };

  const total = sel.features.length;

  return (
    <div data-tour="sites-list" className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 px-4 pt-3 pb-2.5">
        <div className="flex items-baseline gap-2">
          <h2 id="sites-title" className="text-[19px] leading-7 font-extrabold tracking-[-0.01em] text-ink">
            Sites to check
          </h2>
          {!sel.isLoading && !sel.error ? <span className="num text-[13px] text-ink-3">{formatInt(total)}</span> : null}
        </div>
        <OneLine
          text="Sorted by area, largest first. Priority is a label, not a ranking."
          tooltip={meta.data?.priority_rule ? `Sorted by area, largest first. Server priority rule: ${meta.data.priority_rule}` : undefined}
          className="mt-0.5 text-[12px] text-ink-3"
        />
      </div>

      {sel.error ? (
        <div className="px-4">
          <ErrorState error={sel.error} onRetry={sel.refetch} title="Loss sites didn't load" />
        </div>
      ) : sel.isLoading ? (
        <div className="px-4 pt-1">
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
        <ListRoot.Provider value={listRef}>
          <motion.ul
            ref={listRef}
            layoutScroll
            role="listbox"
            tabIndex={0}
            aria-labelledby="sites-title"
            aria-activedescendant={activeId && rank.has(activeId) ? rowDomId(activeId) : undefined}
            onKeyDown={onKeyDown}
            onPointerLeave={() => hover(null)}
            // no scroll anchoring: the browser's anchor fights the rows' FLIP and jumps the list mid-move
            className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-2 outline-none [overflow-anchor:none] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          >
            <AnimatePresence mode="popLayout">
              {rows.map((f, i) => (
                <SiteRow
                  key={f.properties.id}
                  f={f}
                  n={rank.get(f.properties.id) ?? i + 1}
                  index={i}
                  firstShow={!settled}
                  layer={thumbLayer}
                  active={f.properties.id === activeId}
                  hovered={f.properties.id === hoveredId}
                  slide={rows.length <= SLIDE_ROWS}
                  onSelect={select}
                  onHover={hover}
                />
              ))}
            </AnimatePresence>
            {total > MAX_ROWS ? (
              <li role="presentation" className="px-3 py-3 text-[12.5px] text-ink-3">
                Top <span className="num">{formatInt(MAX_ROWS)}</span> of <span className="num">{formatInt(total)}</span> shown.
                Narrow the period or the area to see the rest.
              </li>
            ) : null}
          </motion.ul>
        </ListRoot.Provider>
      )}
    </div>
  );
}

const SiteRow = memo(function SiteRow({
  f,
  n,
  index,
  firstShow,
  layer,
  active,
  hovered,
  slide,
  onSelect,
  onHover,
}: {
  /** rows slide to their new place (motion layout); off for long lists, where measuring every row froze clicks */
  slide: boolean;
  f: PatchFeature;
  n: number;
  index: number;
  /** the list's first show: rows cascade in; later updates enter together */
  firstShow: boolean;
  layer: LayerInfo | null;
  active: boolean;
  hovered: boolean;
  onSelect: (id: string, source: 'list') => void;
  onHover: (id: string | null) => void;
}) {
  const root = useContext(ListRoot);
  const p = f.properties;
  const cause = CAUSES[p.presumed_cause];
  const construction = p.cause_detail === 'construction';
  const causeLabel = p.cause_label ?? (construction ? CONSTRUCTION.label : (cause?.label ?? p.presumed_cause));
  const place = p.protected_area ?? p.district ?? '';

  return (
    <motion.li
      layout={slide ? 'position' : false}
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0, transition: { duration: DUR.panel, ease: EASE_OUT, delay: firstShow ? stagger(index) : 0 } }}
      exit={{ opacity: 0, transition: { duration: exitDur(DUR.panel), ease: EASE_EXIT } }}
      // rows that stay slide to their new place together, in one beat
      transition={{ layout: { duration: DUR.data, ease: EASE_IN_OUT } }}
      id={rowDomId(p.id)}
      data-id={p.id}
      role="option"
      aria-selected={active}
      aria-label={`${n}. ${p.id}, ${formatArea(p.area)}, ${p.year}, ${causeLabel}${place ? `, ${place}` : ''}, ${p.priority_level} priority`}
      onClick={() => onSelect(p.id, 'list')}
      onPointerEnter={() => onHover(p.id)}
      className={cn(
        'group relative flex cursor-pointer items-center gap-3 rounded-2xl px-2 py-2 transition-colors duration-(--duration-hover)',
        active ? 'bg-sage' : hovered ? 'bg-ink/[0.045]' : 'hover:bg-ink/[0.045]',
      )}
    >
      <div className="relative">
        <PatchThumb f={f} layer={layer} root={root ?? undefined} />
        <span className="num absolute -top-1 -left-1 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-ink px-1 text-[11px] font-semibold text-ivory ring-2 ring-paper">
          {n}
        </span>
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <span className="min-w-0 flex-1">
            {/* shared element: this id travels into the card's id pill when the row opens */}
            <motion.span
              // only the row under the pointer or the keyboard cursor carries the shared id (not 226 of them)
              layoutId={hovered || active ? `site-id-${p.id}` : undefined}
              transition={SHARED}
              className={cn('num line inline-block max-w-full align-middle text-[13.5px] font-semibold', active ? 'text-forest' : 'text-ink')}
            >
              {p.id}
            </motion.span>
          </span>
          <PriorityBadge level={p.priority_level} score={p.priority_score} reasons={p.priority_reasons} />
        </div>
        <div className="mt-1 flex min-w-0 items-center gap-1.5 text-[12px] text-ink-3">
          <motion.span layoutId={hovered || active ? `site-area-${p.id}` : undefined} transition={SHARED} className="num shrink-0 font-medium text-ink-2">
            {formatArea(p.area)}
          </motion.span>
          <span aria-hidden>·</span>
          <span className="num shrink-0 text-ink-2">{p.year}</span>
          <span aria-hidden>·</span>
          <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: p.cause_group ? CAUSE_GROUPS[p.cause_group]?.color : cause?.color }} aria-hidden />
          <OneLine text={causeLabel} className="max-w-[48%] shrink text-ink-2" />
          {place ? (
            // The dot travels with the place and they show or hide as one, so a cut row never ends on a lone "·".
            // With under 3.5rem left, the pair wraps onto a clipped second line (the zero-width first item keeps
            // line one), and the cause keeps its room.
            <span className="flex h-[1lh] min-w-0 flex-1 flex-wrap overflow-hidden">
              <span className="h-full w-0" aria-hidden />
              <span className="flex min-w-0 grow basis-14 items-baseline gap-1">
                <span aria-hidden>·</span>
                <OneLine text={place} className="min-w-0 flex-1" />
              </span>
            </span>
          ) : null}
        </div>
      </div>
    </motion.li>
  );
});

const SHARED = { duration: 0.3, ease: EASE_OUT };

const BADGE: Record<Level, string> = {
  High: 'bg-signal text-ink shadow-[inset_0_0_0_1px_rgb(57_83_26/0.25)]',
  Medium: 'bg-sage-2 text-ink-2',
  Low: 'bg-transparent text-ink-3 shadow-[inset_0_0_0_1px_rgb(11_13_12/0.18)]',
};

/** "High priority · score 7: protected area +2, slope ≥ 25° +1": the badge says why, from priority_reasons as is. */
function badgeTitle(level: Level, score?: number, reasons?: string | null): string {
  const head = score === undefined ? `${level} priority` : `${level} priority · score ${score}`;
  const items = splitReasons(reasons).map((r) => (r.points ? `${r.label} ${r.points}` : r.label));
  return items.length ? `${head}: ${items.join(', ')}` : head;
}

export function PriorityBadge({
  level,
  className,
  score,
  reasons,
}: {
  level: Level;
  className?: string;
  score?: number;
  reasons?: string | null;
}) {
  return (
    <span
      className={cn('inline-flex h-[22px] shrink-0 items-center rounded-full px-2.5 text-[12px] font-bold', BADGE[level] ?? BADGE.Low, className)}
      title={badgeTitle(level, score, reasons)}
    >
      {level}
    </span>
  );
}
