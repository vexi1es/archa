// "In plain words" in the site card, right under the pictures: what was lost, where and when, the presumed cause and
// "Field check needed." are always shown; "Why we think so" opens the evidence. The text comes from a fixed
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
      <p className="text-body text-pretty text-ink">{text.summary}</p>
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
                <p className="pt-2 text-small text-pretty text-ink-2">{text.why}</p>
              </motion.div>
            ) : null}
          </AnimatePresence>
          <button
            type="button"
            aria-expanded={open}
            aria-controls={open ? whyId : undefined}
            onClick={() => setOpen((v) => !v)}
            className="mt-2 rounded-sm text-small font-semibold text-forest underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            {open ? 'Hide the evidence' : 'Why we think so'}
          </button>
        </>
      ) : null}
    </Section>
  );
}
