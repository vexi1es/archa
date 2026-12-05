// Presumed causes of the selected loss (deck slide 06: sketch icons with shares) — and the cause filter:
// each row is a toggle. A thin bar on top shows the split at a glance; the share is always next to its n.
import { motion, useReducedMotion } from 'motion/react';
import { Check, TriangleAlert } from 'lucide-react';
import type { CauseGroup } from '@/api/types';
import { Sketch, type SketchName } from '@/components/sketch';
import { Button } from '@/components/ui/button';
import { CAUSE_GROUPS, CAUSE_GROUP_ORDER, GROUP_CLASS, groupOf } from '@/lib/colors';
import { formatInt, roundShares } from '@/lib/format';
import { DUR, EASE_IN_OUT, EASE_OUT } from '@/lib/motion';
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
/** People read "68.2 ha"; two decimals stay in tables and exports. */
const formatHaShort = (ha: number) => (ha < 0.1 ? '<0.1 ha' : `${ha.toFixed(1)} ha`);
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

export function CausePanel() {
  const sel = useSelection();
  const causes = useUi((s) => s.causes);
  const toggleCause = useUi((s) => s.toggleCause);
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

  return (
    <section data-tour="catch-miss" aria-labelledby="causes-title" className="shrink-0 px-4 pt-4 pb-3">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="causes-title" className="caps text-forest">
          Presumed cause
        </h2>
        <span className="line text-[12px] text-ink-3">Click to show or hide</span>
      </div>

      {/* split of the loss area by cause */}
      <div
        className={cn('mt-2.5 flex h-2 gap-[2px] overflow-hidden rounded-full bg-ink/[0.06]', failed && 'invisible')}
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
          // a real but tiny part never reads as "0 %"
          const share = shares[i] === 0 && r.ha > 0 ? '<1 %' : `${shares[i]} %`;
          const hasValue = on && !failed && r.ha > 0;
          return (
            <button
              key={r.group}
              data-tour={TOUR_OF[r.group]}
              type="button"
              aria-pressed={on}
              title={r.group === 'construction' || r.group === 'other_human_clearing' ? 'Both clearing groups show or hide together' : undefined}
              onClick={() => toggleCause(GROUP_CLASS[r.group])}
              className="group flex h-[46px] min-w-0 items-center gap-2.5 rounded-xl px-1.5 text-left transition-colors duration-(--duration-hover) outline-none hover:bg-sage/70 focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Sketch
                name={SKETCH_OF[r.group]}
                size={38}
                className={cn('transition-[opacity,filter] duration-(--duration-panel)', on ? '' : 'opacity-40 grayscale')}
              />
              <span className="min-w-0 flex-1">
                <span className="flex min-w-0 items-center gap-1.5">
                  <span
                    className="size-2 shrink-0 rounded-full"
                    style={{ backgroundColor: s.color, opacity: on ? 1 : 0.35 }}
                    aria-hidden
                  />
                  <span className={cn('line text-[13.5px] font-semibold', on ? 'text-ink' : 'text-ink-3')}>{s.label}</span>
                </span>
                <span className="line block pl-3.5 text-[12px] text-ink-3">
                  {sel.isLoading ? (
                    <span className="inline-block h-2.5 w-24 animate-pulse rounded bg-ink/[0.07] align-middle motion-reduce:animate-none" />
                  ) : !on ? (
                    'Hidden'
                  ) : failed ? (
                    '—'
                  ) : (
                    <>
                      <span className="tabular-nums">{formatInt(r.n)}</span> {plural(r.n, 'site', 'sites')}
                      {total > 0 && r.n > 0 ? <>, {share} of the area</> : null}
                    </>
                  )}
                </span>
              </span>
              <span className={cn('shrink-0 text-[13.5px] font-bold tabular-nums', hasValue ? 'text-forest' : 'text-ink-3/60')}>
                {sel.isLoading ? '' : hasValue ? formatHaShort(r.ha) : '—'}
              </span>
              <motion.span
                className={cn(
                  'grid size-[18px] shrink-0 place-items-center rounded-[6px] border',
                  on ? 'border-forest bg-forest text-ivory' : 'border-ink/25 bg-transparent text-transparent',
                )}
                initial={false}
                animate={{ scale: on ? 1 : 0.92 }}
                transition={{ duration: DUR.hover, ease: EASE_OUT }}
                aria-hidden
              >
                <Check className="size-3" strokeWidth={3.25} />
              </motion.span>
            </button>
          );
        })}
      </div>
      {failed ? (
        <motion.p
          role="alert"
          className="mt-1 flex items-center gap-2 text-[13.5px] text-ink-2"
          initial={reduce ? false : { opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: DUR.panel, ease: EASE_OUT }}
        >
          <TriangleAlert className="size-4 shrink-0 text-destructive" aria-hidden />
          <span className="line min-w-0">Causes didn't load</span>
          <Button variant="outline" size="sm" className="ml-auto h-7 rounded-full" onClick={() => sel.refetch()}>
            Retry
          </Button>
        </motion.p>
      ) : null}
      <p className="line mt-1.5 text-[12px] text-ink-3">Causes are presumed until someone checks on the ground.</p>
    </section>
  );
}
