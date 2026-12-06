// Sites to check (brief §3.1, deck "Check these first"): the current selection, largest first (DECISIONS §3: priority
// is a rule-based label, never the order), the server's points rule in the sort line's tooltip. Never "Alerts".
// Each row (SPEC §2.8): a satellite thumbnail with the outline and the rank, the ID and the priority badge on line 1,
// "area  year  ● short cause" on line 2. Line 2 uses the short cause name (causeShort) so it never ends in "…" at
// 1280 px; the full cause and the place are in the row's title and aria label. The place left line 2 (CR-06): with
// a protected area it needs ~186 px and line 2 has ~40 px left at 1280 and ~100 px at 1920.
// Hover (or ↑/↓) lights the site on the map; a click (or Enter) flies there and opens its card.
import { createContext, memo, useContext, useEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useMeta } from '@/api/client';
import type { LayerInfo, Level, PatchFeature } from '@/api/types';
import { splitReasons } from '@/components/card/text';
import { EmptyState, ErrorState, LoadingState } from '@/components/States';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { CAUSE_GROUPS, causeLabel, groupOf } from '@/lib/colors';
import { formatArea, formatInt } from '@/lib/format';
import { DUR, EASE_EXIT, EASE_IN_OUT, EASE_OUT, exitDur, prefersReducedMotion, stagger } from '@/lib/motion';
import { causeShort } from '@/lib/plainWords';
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
const SORT_LINE = 'Largest first. Priority is a rule-based label.';

/**
 * The server rule also states the server's own order ("Flagged patches last; then priority points (…), then area").
 * The list is sorted by area, so the tooltip keeps only the points (DECISIONS §3); any other wording is shown whole.
 */
function priorityRule(rule: string): string {
  const points = rule.match(/\(([^()]*\+\d[^()]*)\)/);
  return points ? `points for ${points[1]}` : rule;
}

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
  const setPeriod = useUi((s) => s.setPeriod);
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
  const firstYear = Math.min(...years);
  const lastYear = Math.max(...years);
  // "Show all years" only when the years are what hides the sites; otherwise one step back to everything
  const yearsHide = !(period.from <= firstYear && period.to >= lastYear) && causes.length > 0 && !sel.areaMissing;
  const rule = meta.data?.priority_rule;

  return (
    <div data-tour="sites-list" className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 px-4 pt-3 pb-2">
        <div className="flex items-baseline gap-2">
          <h2 id="sites-title" className="text-title text-ink">
            Sites to check
          </h2>
          {!sel.isLoading && !sel.error ? <span className="num text-small text-ink-3">{formatInt(total)}</span> : null}
        </div>
        {rule ? (
          <Tooltip>
            <TooltipTrigger asChild>
              {/* the sentence itself opens the rule (hover or focus): no extra icon in the header */}
              <p
                tabIndex={0}
                className="line w-fit max-w-full cursor-help rounded-sm text-caption text-ink-3 outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {SORT_LINE}
              </p>
            </TooltipTrigger>
            <TooltipContent side="bottom" className="max-w-[280px] text-pretty">
              Priority label: {priorityRule(rule)}
            </TooltipContent>
          </Tooltip>
        ) : (
          <p className="line text-caption text-ink-3">{SORT_LINE}</p>
        )}
      </div>

      {sel.error ? (
        <div className="px-4">
          <ErrorState error={sel.error} onRetry={sel.refetch} title="Sites didn't load" />
        </div>
      ) : sel.isLoading ? (
        <div className="px-4 pt-1">
          <LoadingState label="Loading sites" rows={6} />
        </div>
      ) : total === 0 ? (
        <div className="px-4">
          <EmptyState
            title="No sites match these filters"
            reason={emptyReason({ areaMissing: sel.areaMissing, area, period, causes })}
            sketch="presumed"
            action={
              yearsHide ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 rounded-full px-3 text-small"
                  onClick={() => setPeriod({ from: firstYear, to: lastYear })}
                >
                  Show all years
                </Button>
              ) : (
                <Button variant="outline" size="sm" className="h-8 rounded-full px-3 text-small" onClick={() => resetFilters([...years])}>
                  Reset filters
                </Button>
              )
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
            // no scroll anchoring: the browser's anchor fights the rows' FLIP and jumps the list mid-move.
            // pl-2 + row px-2 puts the thumbnails on the header's 16 px edge; pr-1 because the scrollbar adds its own gap.
            className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1 pb-2 pl-2 outline-none [overflow-anchor:none] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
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
              <li role="presentation" className="px-3 py-3 text-caption text-ink-3">
                Showing the largest <span className="num">{formatInt(MAX_ROWS)}</span> of <span className="num">{formatInt(total)}</span>.
                Narrow the years or the area to see the rest.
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
  const group = CAUSE_GROUPS[groupOf(p)];
  // the full wording ("Other clearing by people (presumed)" …) for the title and the aria label; line 2 says it short
  const full = causeLabel(p);
  const short = causeShort(p);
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
      aria-label={`${n}. ${p.id}, ${formatArea(p.area)}, ${p.year}, ${full}${place ? `, ${place}` : ''}, ${p.priority_level} priority`}
      // the full cause wording and the place, which line 2 leaves out (DECISIONS §1, CR-06)
      title={place ? `${full} · ${place}` : full}
      // a tap opens the row it started on, even if the page shifts under the finger before the click (phone)
      onPointerDown={() => {
        lastDown = { id: p.id, t: performance.now() };
      }}
      onClick={() => onSelect(lastDown && performance.now() - lastDown.t < 1000 ? lastDown.id : p.id, 'list')}
      onPointerEnter={() => onHover(p.id)}
      // SPEC §2.8 list row: thumb 48 | ID + badge over "area  year  ● cause"; selected = sage + forest bar
      className={cn(
        'group relative grid min-h-16 cursor-pointer grid-cols-[48px_minmax(0,1fr)_auto] content-center items-center gap-x-3 gap-y-1 rounded-xl px-2 py-2 transition-[background-color,box-shadow] duration-(--duration-hover) ease-out',
        active ? 'bg-surface-2 shadow-[inset_3px_0_0_var(--color-forest)]' : hovered ? 'bg-surface-2' : 'hover:bg-surface-2',
      )}
    >
      <div className="relative row-span-2">
        <PatchThumb f={f} layer={layer} root={root ?? undefined} size={48} />
        <span className="num absolute -top-1 -left-1 grid h-5 min-w-5 place-items-center rounded-full bg-ink px-1 text-caption font-semibold text-ivory ring-2 ring-surface">
          {n}
        </span>
      </div>
      <span className="min-w-0">
        {/* shared element: this id travels into the card's id pill when the row opens */}
        <motion.span
          // only the row under the pointer carries the shared id (not 226 of them; and never a row that becomes
          // active after the card opened, which would take the id away from the card's header)
          layoutId={hovered ? `site-id-${p.id}` : undefined}
          transition={SHARED}
          className={cn('num line inline-block max-w-full align-middle text-body font-semibold', active ? 'text-forest' : 'text-ink')}
        >
          {p.id}
        </motion.span>
      </span>
      <PriorityBadge level={p.priority_level} score={p.priority_score} reasons={p.priority_reasons} />
      {/* area, year and the short cause with its colour dot: space separates them (a "·" would cost the 10 px that
          "Natural degradation" needs at 1280) */}
      <div className="col-span-2 col-start-2 flex min-w-0 items-center gap-2.5 text-small text-ink-2">
        <motion.span layoutId={hovered ? `site-area-${p.id}` : undefined} transition={SHARED} className="num shrink-0">
          {formatArea(p.area)}
        </motion.span>
        <span className="num shrink-0">{p.year}</span>
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: group.color }} aria-hidden />
          {/* the short name fits at 1280 px; the ellipsis is only a fallback for narrower screens (full text in title) */}
          <span className="line min-w-0">{short}</span>
        </span>
      </div>
    </motion.li>
  );
});

const SHARED = { duration: 0.3, ease: EASE_OUT };
let lastDown: { id: string; t: number } | null = null;

/**
 * SPEC §2.8 badge: 24 px, sentence case, the word always. Medium uses surface-3 (the stronger sage) instead of
 * surface-2 so it stays visible on a hovered or selected row, which is surface-2 itself.
 */
const BADGE: Record<Level, string> = {
  High: 'bg-accent text-ink',
  Medium: 'bg-surface-3 text-ink',
  Low: 'border border-line-strong text-ink-2',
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
      className={cn(
        'inline-flex h-6 shrink-0 items-center rounded-full px-2.5 text-caption font-semibold',
        BADGE[level] ?? BADGE.Low,
        className,
      )}
      title={badgeTitle(level, score, reasons)}
    >
      {level}
    </span>
  );
}
