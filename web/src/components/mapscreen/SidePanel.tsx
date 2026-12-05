// Right column of the Map screen, one rounded panel with two layers:
//   overview — presumed causes (the cause filter) and "Check these first" (Loss sites);
//   card     — the patch card, sliding in over it when a patch is selected, with Back and Previous / Next.
// The overview stays mounted under the card (inert), so its scroll position and keyboard cursor survive.
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { LossSitesList } from '@/components/LossSitesList';
import { PatchCard } from '@/components/PatchCard';
import { DUR, EASE_IN_OUT, EASE_OUT, exitDur } from '@/lib/motion';
import { useSelection } from '@/lib/useSelection';
import { useUi } from '@/store/ui';
import { CausePanel } from './CausePanel';

/** The card slides in and settles; it leaves ~30% faster, and the overview comes back in the same beat. */
const ENTER = { duration: DUR.sheet, ease: EASE_OUT };
const LEAVE = { duration: exitDur(DUR.sheet), ease: EASE_IN_OUT };
/** Reduced motion: no slide, the two layers cross-fade. */
const FADE = { duration: 0.15, ease: EASE_OUT };

export function SidePanel() {
  const selectedId = useUi((s) => s.selectedId);
  const select = useUi((s) => s.select);
  const sel = useSelection();
  const open = !!selectedId;
  // MotionConfig "user" would only drop the slide and pop the card in; reduced motion gets a fade instead
  const reduce = useReducedMotion();

  const index = useMemo(
    () => (selectedId ? sel.features.findIndex((f) => f.properties.id === selectedId) : -1),
    [sel.features, selectedId],
  );
  const total = sel.features.length;

  // Keyboard users stay where they were: opening a patch from the list moves focus to the card's Back button,
  // closing it (Back, Esc) returns focus to the list, whose cursor is already on that patch.
  const asideRef = useRef<HTMLElement>(null);
  const wasOpen = useRef(open);
  useEffect(() => {
    const aside = asideRef.current;
    const was = wasOpen.current;
    wasOpen.current = open;
    if (!aside || open === was) return;
    const a = document.activeElement;
    const ours = !a || a === document.body || aside.contains(a);
    if (!ours) return; // a click on the map or in the header keeps its focus
    // The card is already in the DOM (AnimatePresence mounts it in this commit); preventScroll keeps the slide clean.
    const target = open ? '[data-card-back]' : '[role=listbox]';
    aside.querySelector<HTMLElement>(target)?.focus({ preventScroll: true });
  }, [open]);

  const go = useCallback(
    (step: number) => {
      const f = sel.features[index + step];
      if (f) select(f.properties.id, 'list');
    },
    [sel.features, index, select],
  );

  return (
    <aside
      ref={asideRef}
      aria-label="Loss sites"
      className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-3xl border bg-paper max-lg:h-[80vh] max-lg:flex-none"
    >
      <motion.div
        inert={open}
        aria-hidden={open || undefined}
        className="absolute inset-0 flex min-h-0 flex-col"
        initial={false}
        animate={{ x: open && !reduce ? -28 : 0, opacity: open ? 0 : 1 }}
        transition={reduce ? FADE : open ? ENTER : LEAVE}
      >
        <CausePanel />
        <div className="mx-4 h-px shrink-0 bg-ink/10" aria-hidden />
        <LossSitesList hidden={open} />
      </motion.div>

      <AnimatePresence initial={false}>
        {selectedId ? (
          <motion.div
            key="card"
            className="absolute inset-0 z-10 bg-paper"
            initial={reduce ? { opacity: 0 } : { x: '100%' }}
            animate={reduce ? { opacity: 1 } : { x: 0 }}
            exit={reduce ? { opacity: 0, transition: FADE } : { x: '100%', transition: LEAVE }}
            transition={reduce ? FADE : ENTER}
          >
            <PatchCard
              id={selectedId}
              onClose={() => select(null)}
              nav={
                index >= 0
                  ? {
                      index,
                      total,
                      onPrev: index > 0 ? () => go(-1) : undefined,
                      onNext: index < total - 1 ? () => go(1) : undefined,
                    }
                  : undefined
              }
            />
          </motion.div>
        ) : null}
      </AnimatePresence>
    </aside>
  );
}
