// Presumed causes of the selected loss (deck slide 06: sketch icons with shares) — and the cause filter:
// each row is a toggle. A thin bar on top shows the split at a glance; the share is always next to its n.
import { Fragment } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Check, TriangleAlert } from 'lucide-react';
import type { Cause } from '@/api/types';
import { Sketch, type SketchName } from '@/components/sketch';
import { Button } from '@/components/ui/button';
import { CAUSES, CAUSE_GROUPS, CONSTRUCTION } from '@/lib/colors';
import { formatArea, formatInt, roundShares } from '@/lib/format';
import { DUR, EASE_IN_OUT, EASE_OUT } from '@/lib/motion';
import { useSelection } from '@/lib/useSelection';
import { cn } from '@/lib/utils';
import { useUi } from '@/store/ui';

const SKETCH_OF: Record<Cause, SketchName> = { logging: 'logging', fire: 'fire', natural_degradation: 'degradation' };
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

export function CausePanel() {
  const sel = useSelection();
  const causes = useUi((s) => s.causes);
  const toggleCause = useUi((s) => s.toggleCause);
  const rows = sel.summary.byCause;
  const total = rows.reduce((a, r) => a + (causes.includes(r.cause) ? r.ha : 0), 0);
  // Each shown cause's part of the shown loss, in whole percents that add up to 100 (hidden causes count 0).
  const shares = roundShares(rows.map((r) => (causes.includes(r.cause) ? r.ha : 0)));
  // MotionConfig "user" only stops transforms; the split re-proportions by flex-grow, so it checks the setting too.
  const reduce = useReducedMotion();
  // A failed load must not read as "0 patches · 0 m²": the rows show "—" and one line offers Retry.
  const failed = !!sel.error;
  // "Logging" holds the clearings next to roads that the rules call construction: said on its own line
  const build = sel.features.reduce(
    (a, f) =>
      (f.properties.cause_group ? f.properties.cause_group === 'construction' : f.properties.cause_detail === 'construction')
        ? { n: a.n + 1, ha: a.ha + f.properties.area }
        : a,
    { n: 0, ha: 0 },
  );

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
        {rows.flatMap((r) => {
          const shown = causes.includes(r.cause) && total > 0;
          // logging splits into construction and other clearing, in the colours the map uses for them
          const parts =
            r.cause === 'logging' && build.ha > 0
              ? [
                  { key: 'construction', ha: build.ha, color: CAUSE_GROUPS.construction.color },
                  { key: 'logging', ha: Math.max(0, r.ha - build.ha), color: CAUSE_GROUPS.other_human_clearing.color },
                ]
              : [{ key: r.cause, ha: r.ha, color: CAUSES[r.cause].color }];
          return parts.map((x) => {
            // Every part keeps its segment: hiding a cause shrinks it to nothing while the others widen together.
            const g = shown ? x.ha / total : 0;
            return (
              <motion.span
                key={x.key}
                className="h-full first:rounded-l-full last:rounded-r-full"
                style={{ backgroundColor: x.color }}
                initial={false}
                animate={g > 0 ? { display: 'block', flexGrow: g } : { flexGrow: 0, transitionEnd: { display: 'none' } }}
                transition={reduce ? { duration: 0 } : { duration: DUR.data, ease: EASE_IN_OUT }}
              />
            );
          });
        })}
      </div>

      <div role="group" aria-labelledby="causes-title" className="mt-2 -mx-1.5 flex flex-col">
        {rows.map((r, i) => {
          const s = CAUSES[r.cause];
          const on = causes.includes(r.cause);
          // a real but tiny part never reads as "0%"
          const share = shares[i] === 0 && r.ha > 0 ? '<1%' : `${shares[i]}%`;
          // a shown cause with no loss reads "—", not "0 m²"
          const hasValue = on && !failed && r.ha > 0;
          return (
            <Fragment key={r.cause}>
              <button
                type="button"
                data-tour={`cause-${r.cause}`}
                aria-pressed={on}
                onClick={() => toggleCause(r.cause)}
                className={cn(
                  'group flex h-[46px] min-w-0 items-center gap-2.5 rounded-xl px-1.5 text-left transition-colors duration-(--duration-hover) outline-none hover:bg-sage/70 focus-visible:ring-2 focus-visible:ring-ring',
                )}
              >
                <Sketch
                  name={SKETCH_OF[r.cause]}
                  size={38}
                  className={cn('transition-[opacity,filter] duration-(--duration-panel)', on ? '' : 'opacity-40 grayscale')}
                />
                <span className="min-w-0 flex-1">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: s.color, opacity: on ? 1 : 0.35 }} aria-hidden />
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
                        <span className="num">{formatInt(r.n)}</span> {plural(r.n, 'patch', 'patches')}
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
                <span className={cn('num shrink-0 text-[13.5px] font-semibold', hasValue ? 'text-forest' : 'text-ink-3/60')}>
                  {sel.isLoading ? '' : hasValue ? formatArea(r.ha) : '—'}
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
              {r.cause === 'logging' && on && !failed && build.n > 0 ? (
                <p data-tour="cause-construction" className="-mt-1 mb-1 flex h-5 min-w-0 items-center gap-2 pr-[30px] pl-[54px] text-[12px] text-ink-3">
                  <CONSTRUCTION.icon className="size-3.5 shrink-0" style={{ color: CAUSE_GROUPS.construction.color }} aria-hidden />
                  <span className="line min-w-0 flex-1">
                    incl. <span className="text-ink-2">construction</span> by roads,{' '}
                    <span className="num">{formatInt(build.n)}</span> {plural(build.n, 'patch', 'patches')}
                  </span>
                  <span className="num shrink-0 text-ink-2">{formatArea(build.ha)}</span>
                </p>
              ) : null}
            </Fragment>
          );
        })}
      </div>
      {failed ? (
        <motion.p
          role="alert"
          className="mt-1 flex items-center gap-2 text-[13px] text-ink-2"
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
