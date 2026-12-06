// Presumed causes of the selected loss (deck slide 06: sketch icons with shares) — and the cause filter.
// Four cause groups in one order on every screen (lib/colors CAUSE_GROUP_ORDER). Each row is a toggle that works on
// the task class behind its group, so the two clearing groups show or hide together. A thin bar on top shows the
// split at a glance; the share is always next to its n. SPEC §4 D + DECISIONS §1–2: a sentence-case title, rows
// 40 px with 32 px art, "139 sites · 73% of the loss", hectares with two decimals. The toggle hint and what a group
// means sit in each row's tooltip and description, not on screen. Everything fits at 1280 px without an ellipsis.
// The numbers come from the same selection as the headline and the list (DECISIONS §6), so they add up to it.
import { useId } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Check, CloudOff } from 'lucide-react';
import type { CauseGroup } from '@/api/types';
import { Sketch, type SketchName } from '@/components/sketch';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { CAUSE_GROUPS, CAUSE_GROUP_ORDER, GROUP_CLASS, groupOf } from '@/lib/colors';
import { formatArea, formatInt, roundShares } from '@/lib/format';
import { DUR, EASE_IN_OUT, EASE_OUT } from '@/lib/motion';
import { PLAIN_CHECK } from '@/lib/plainWords';
import { useSelection } from '@/lib/useSelection';
import { cn } from '@/lib/utils';
import { useUi } from '@/store/ui';

const SKETCH_OF: Record<CauseGroup, SketchName> = {
  construction: 'construction',
  other_human_clearing: 'logging',
  natural_degradation: 'degradation',
  fire: 'fire',
};
/** Tour anchors (NIGHT/tour_contract.md v2): the task-class names, plus the construction row. */
const TOUR_OF: Record<CauseGroup, string> = {
  construction: 'cause-construction',
  other_human_clearing: 'cause-logging',
  natural_degradation: 'cause-natural_degradation',
  fire: 'cause-fire',
};
/** What a group means, where one sentence helps (the construction rule: pipeline process.py, copy.md D). */
const MEANS: Partial<Record<CauseGroup, string>> = {
  construction: 'Construction: more built-up ground within 200 m of a road.',
  other_human_clearing: 'Tree removal by people, purpose unknown.',
};
const isClearing = (g: CauseGroup) => GROUP_CLASS[g] === 'logging';
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
/** "68.17 ha" → ["68.17", "ha"], "120 m²" → ["120", "m²"], "—" → ["—", ""]. */
const splitUnit = (s: string): [string, string] => {
  const i = s.lastIndexOf(' ');
  return i > 0 ? [s.slice(0, i), s.slice(i + 1)] : [s, ''];
};

export function CausePanel() {
  const sel = useSelection();
  const causes = useUi((s) => s.causes);
  const toggleCause = useUi((s) => s.toggleCause);
  const uid = useId();
  // Four cause groups in one order on every screen; the filter still works on the task class behind each group.
  const shownClass = (g: CauseGroup) => causes.includes(GROUP_CLASS[g]);
  const sums = new Map<CauseGroup, { n: number; ha: number }>(CAUSE_GROUP_ORDER.map((g) => [g, { n: 0, ha: 0 }]));
  for (const f of sel.features) {
    const x = sums.get(groupOf(f.properties));
    if (x) {
      x.n += 1;
      x.ha += f.properties.area;
    }
  }
  const rows = CAUSE_GROUP_ORDER.map((g) => ({ group: g, ...sums.get(g)! }));
  const total = rows.reduce((a, r) => a + (shownClass(r.group) ? r.ha : 0), 0);
  // whole percents that add up to 100 (hidden groups count 0)
  const shares = roundShares(rows.map((r) => (shownClass(r.group) ? r.ha : 0)));
  // MotionConfig "user" only stops transforms; the split re-proportions by flex-grow, so it checks the setting too.
  const reduce = useReducedMotion();
  // A failed load must not read as "0 sites": the rows show "—" and one line offers Retry.
  const failed = !!sel.error;
  const hintId = `${uid}-hint`;
  const hintClearingId = `${uid}-hint-clearing`;

  return (
    <section data-tour="catch-miss" aria-labelledby="causes-title" className="shrink-0 px-4 pt-4 pb-3">
      <h2 id="causes-title" className="text-title text-ink">
        Presumed cause
      </h2>
      {/* Each row's description (aria-describedby reads hidden text too, so it stays out of the reading order);
          sighted users get the same words in the row's tooltip. */}
      <span id={hintId} hidden>
        Shows or hides these sites on the map and in the list.
      </span>
      <span id={hintClearingId} hidden>
        Shows or hides both clearing groups on the map and in the list.
      </span>
      {CAUSE_GROUP_ORDER.map((g) =>
        MEANS[g] ? (
          <span key={g} id={`${uid}-means-${g}`} hidden>
            {MEANS[g]}
          </span>
        ) : null,
      )}

      {/* split of the loss area by cause */}
      <div
        className={cn('mt-3 flex h-2 gap-[2px] overflow-hidden rounded-full bg-ink/[0.06]', failed && 'invisible')}
        aria-hidden
      >
        {rows.map((r) => {
          const g = shownClass(r.group) && total > 0 ? r.ha / total : 0;
          return (
            <motion.span
              key={r.group}
              className="h-full first:rounded-l-full last:rounded-r-full"
              style={{ backgroundColor: CAUSE_GROUPS[r.group].color }}
              initial={false}
              animate={g > 0 ? { display: 'block', flexGrow: g } : { flexGrow: 0, transitionEnd: { display: 'none' } }}
              transition={reduce ? { duration: 0 } : { duration: DUR.data, ease: EASE_IN_OUT }}
            />
          );
        })}
      </div>

      <div role="group" aria-labelledby="causes-title" className="mt-2 -mx-1.5 flex flex-col">
        {rows.map((r, i) => {
          const s = CAUSE_GROUPS[r.group];
          const on = shownClass(r.group);
          // a real but tiny part never reads as "0%"
          const share = shares[i] === 0 && r.ha > 0 ? '<1%' : `${shares[i]}%`;
          // a shown group with no loss reads "—", not "0 m²"
          const hasValue = on && !failed && r.ha > 0;
          const clearing = isClearing(r.group);
          const means = MEANS[r.group];
          const meansId = means ? `${uid}-means-${r.group}` : null;
          const hint = `Click to ${on ? 'hide' : 'show'} ${clearing ? 'both clearing groups' : 'these sites'} on the map and in the list.`;
          const value = splitUnit(formatArea(r.ha));
          return (
            <Tooltip key={r.group}>
              <TooltipTrigger asChild>
                <button
                  data-tour={TOUR_OF[r.group]}
                  type="button"
                  aria-pressed={on}
                  aria-describedby={[meansId, clearing ? hintClearingId : hintId].filter(Boolean).join(' ')}
                  onClick={() => toggleCause(GROUP_CLASS[r.group])}
                  className="flex h-10 min-w-0 items-center gap-2 rounded-xl px-1.5 text-left transition-colors duration-(--duration-hover) outline-none hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Sketch
                    name={SKETCH_OF[r.group]}
                    size={32}
                    className={cn('transition-[opacity,filter] duration-(--duration-panel)', on ? '' : 'opacity-40 grayscale')}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex min-w-0 items-center gap-1">
                      <span
                        className="size-2 shrink-0 rounded-full"
                        style={{ backgroundColor: s.color, opacity: on ? 1 : 0.35 }}
                        aria-hidden
                      />
                      <span className={cn('line text-body font-semibold', on ? 'text-ink' : 'text-ink-3')}>{s.label}</span>
                    </span>
                    <span className="line block text-small text-ink-3">
                      {sel.isLoading ? (
                        <span className="inline-block h-2.5 w-24 animate-pulse rounded-sm bg-surface-3 align-middle motion-reduce:animate-none" />
                      ) : !on ? (
                        'Hidden'
                      ) : failed ? (
                        '—'
                      ) : (
                        <>
                          <span className="num">{formatInt(r.n)}</span> {plural(r.n, 'site', 'sites')}
                          {total > 0 && r.n > 0 ? (
                            <>
                              {' '}
                              · <span className="num">{share}</span> of the loss
                            </>
                          ) : null}
                        </>
                      )}
                    </span>
                  </span>
                  {/* the number in mono, its unit in the text face and ink-3 (SPEC §2.2): the label keeps room at 1280 */}
                  <span className="shrink-0 text-body whitespace-nowrap">
                    {sel.isLoading ? null : hasValue ? (
                      <>
                        <span className="num font-semibold text-forest">{value[0]}</span>
                        {value[1] ? <span className="text-ink-3"> {value[1]}</span> : null}
                      </>
                    ) : (
                      <span className="num text-ink-3">—</span>
                    )}
                  </span>
                  {/* SPEC §2.10: a 16 px checkbox, forest when checked */}
                  <motion.span
                    className={cn(
                      'grid size-4 shrink-0 place-items-center rounded-sm border',
                      on ? 'border-forest bg-forest text-ivory' : 'border-ink/25 bg-transparent text-transparent',
                    )}
                    initial={false}
                    animate={{ scale: on ? 1 : 0.92 }}
                    transition={{ duration: DUR.hover, ease: EASE_OUT }}
                    aria-hidden
                  >
                    <Check className="size-3" strokeWidth={3} />
                  </motion.span>
                </button>
              </TooltipTrigger>
              <TooltipContent side="left" sideOffset={8}>
                {means ? (
                  <span>
                    <span className="block">{means}</span>
                    <span className="block text-bg/70">{hint}</span>
                  </span>
                ) : (
                  hint
                )}
              </TooltipContent>
            </Tooltip>
          );
        })}
      </div>
      {failed ? (
        <motion.p
          role="alert"
          className="mt-1 flex items-center gap-2 text-small text-ink-2"
          initial={reduce ? false : { opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: DUR.panel, ease: EASE_OUT }}
        >
          <CloudOff className="size-5 shrink-0 text-danger" aria-hidden />
          <span className="line min-w-0">Couldn't load the causes.</span>
          <Button variant="outline" size="sm" className="ml-auto h-8 rounded-full px-3 text-small" onClick={() => sel.refetch()}>
            Retry
          </Button>
        </motion.p>
      ) : null}
      <p className="line mt-2 text-caption text-ink-3">Causes are presumed. {PLAIN_CHECK}</p>
    </section>
  );
}
