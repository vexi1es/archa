// Presumed causes of the selected loss (deck slide 06: sketch icons with shares) — and the cause filter:
// each row is a toggle. A thin bar on top shows the split at a glance; the share is always next to its n.
import { Fragment } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Check } from 'lucide-react';
import type { Cause } from '@/api/types';
import { Sketch, type SketchName } from '@/components/sketch';
import { CAUSES, CAUSE_GROUPS, CONSTRUCTION } from '@/lib/colors';
import { formatArea, formatInt, formatPercent } from '@/lib/format';
import { DUR, EASE_OUT } from '@/lib/motion';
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
  // MotionConfig "user" only stops transforms; the split re-proportions by flex-grow, so it checks the setting too.
  const reduce = useReducedMotion();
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
        <span className="line text-[11.5px] text-ink-3">Click to show or hide</span>
      </div>

      {/* split of the loss area by cause */}
      <div className="mt-2.5 flex h-2 gap-[2px] overflow-hidden rounded-full bg-ink/[0.06]" aria-hidden>
        {rows.flatMap((r) => {
          if (!causes.includes(r.cause) || total <= 0 || r.ha <= 0) return [];
          // logging splits into construction and other clearing, in the colours the map uses for them
          const parts =
            r.cause === 'logging' && build.ha > 0
              ? [
                  { key: 'construction', ha: build.ha, color: CAUSE_GROUPS.construction.color },
                  { key: 'logging', ha: Math.max(0, r.ha - build.ha), color: CAUSE_GROUPS.other_human_clearing.color },
                ]
              : [{ key: r.cause, ha: r.ha, color: CAUSES[r.cause].color }];
          return parts.map((x) => (
            <motion.span
              key={x.key}
              className="h-full first:rounded-l-full last:rounded-r-full"
              style={{ backgroundColor: x.color }}
              initial={false}
              animate={{ flexGrow: x.ha / total }}
              transition={reduce ? { duration: 0 } : { duration: 0.45, ease: EASE_OUT }}
            />
          ));
        })}
      </div>

      <div role="group" aria-labelledby="causes-title" className="mt-2 -mx-1.5 flex flex-col">
        {rows.map((r) => {
          const s = CAUSES[r.cause];
          const on = causes.includes(r.cause);
          return (
            <Fragment key={r.cause}>
              <button
                type="button"
                aria-pressed={on}
                onClick={() => toggleCause(r.cause)}
                className={cn(
                  'group flex h-[46px] min-w-0 items-center gap-2.5 rounded-xl px-1.5 text-left transition-colors duration-(--duration-hover) outline-none hover:bg-sage/70 focus-visible:ring-2 focus-visible:ring-ring/60',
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
                    ) : on ? (
                      <>
                        <span className="num">{formatInt(r.n)}</span> {plural(r.n, 'patch', 'patches')}
                        {total > 0 && r.n > 0 ? (
                          <>
                            {' '}
                            · <span className="num">{formatPercent(r.ha / total, 0)}</span> of the area
                          </>
                        ) : null}
                      </>
                    ) : (
                      'Hidden'
                    )}
                  </span>
                </span>
                <span className={cn('num shrink-0 text-[13.5px] font-semibold', on ? 'text-forest' : 'text-ink-3/60')}>
                  {sel.isLoading ? '' : on ? formatArea(r.ha) : '—'}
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
              {r.cause === 'logging' && on && build.n > 0 ? (
                <p className="-mt-1 mb-1 flex h-5 min-w-0 items-center gap-2 pr-[30px] pl-[54px] text-[12px] text-ink-3">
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
      <p className="line mt-1.5 text-[12px] text-ink-3">Causes are presumed until someone checks on the ground.</p>
    </section>
  );
}
