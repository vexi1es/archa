// "In plain words" in the patch card, right under the pictures: what was lost, where and when, the presumed cause and
// "Requires field check." are always shown; "Why we think so" opens the evidence. The text comes from a fixed
// template in the browser (lib/plainWords.ts): no network, no key, no language model.
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useId, useMemo, useState } from 'react';
import type { PatchProps } from '@/api/types';
import { Section } from '@/components/card/parts';
import { DUR, EASE_EXIT, EASE_OUT, exitDur } from '@/lib/motion';
import { plainWords, type PlainInput } from '@/lib/plainWords';

export function PlainWords({ p }: { p: PatchProps }) {
  const text = useMemo(() => plainWords(p as PlainInput), [p]);
  const [open, setOpen] = useState(false);
  const reduce = useReducedMotion();
  const whyId = useId();
  return (
    <Section title="In plain words">
      <p className="text-[13.5px] leading-[1.55] text-pretty text-ink">{text.summary}</p>
      {text.why ? (
        <>
          <AnimatePresence initial={false}>
            {open ? (
              <motion.div
                key="why"
                id={whyId}
                className="overflow-hidden"
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1, transition: { duration: reduce ? 0 : DUR.panel, ease: EASE_OUT } }}
                exit={{ height: 0, opacity: 0, transition: { duration: reduce ? 0 : exitDur(DUR.panel), ease: EASE_EXIT } }}
              >
                <p className="pt-2 text-[13.5px] leading-[1.55] text-pretty text-ink-2">{text.why}</p>
              </motion.div>
            ) : null}
          </AnimatePresence>
          <button
            type="button"
            aria-expanded={open}
            aria-controls={open ? whyId : undefined}
            onClick={() => setOpen((v) => !v)}
            className="mt-1.5 -ml-1 rounded-md px-1 py-0.5 text-[12px] font-semibold text-forest underline-offset-[3px] transition-colors duration-(--duration-hover) outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
          >
            {open ? 'Hide the evidence' : 'Why we think so'}
          </button>
        </>
      ) : null}
    </Section>
  );
}
