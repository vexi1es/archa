// Right column of the Map screen, one rounded panel with two layers:
//   overview — presumed causes (the cause filter) and "Check these first" (Loss sites);
//   card     — the patch card, fading in over it when a patch is selected, with Back and Previous / Next.
// The overview stays mounted under the card (inert), so its scroll position and keyboard cursor survive.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { LossSitesList } from '@/components/LossSitesList';
import { PatchCard } from '@/components/PatchCard';
import { DUR, EASE_IN_OUT, EASE_OUT, exitDur } from '@/lib/motion';
import { useSelection } from '@/lib/useSelection';
import { afterFreshFrame } from '@/lib/utils';
import { useUi } from '@/store/ui';
import { CausePanel } from './CausePanel';

/** The card fades in as the overview drifts aside; it leaves ~30% faster, and the overview comes back in the same beat. */
const ENTER = { duration: DUR.sheet, ease: EASE_OUT };
const LEAVE = { duration: exitDur(DUR.sheet), ease: EASE_IN_OUT };
/** Reduced motion: nothing drifts, the two layers only cross-fade. */
const FADE = { duration: 0.15, ease: EASE_OUT };

/** The last input was a key (not a pointer): only then does the moved focus show its ring. */
let lastInputWasKey = false;
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', () => (lastInputWasKey = true), true);
  window.addEventListener('pointerdown', () => (lastInputWasKey = false), true);
}

export function SidePanel() {
  const selectedId = useUi((s) => s.selectedId);
  const select = useUi((s) => s.select);
  const sel = useSelection();
  const open = !!selectedId;
  // reduced motion: the overview stays put and the layers cross-fade a little faster
  const reduce = useReducedMotion();
  // the id the card opened on: only that opening flies the row's id and area into the card (Previous / Next do not)
  const openedOn = useRef<string | null>(null);
  if (!open) openedOn.current = null;
  // only a click on a list row flies the id in; from the map, a link or the tour the header simply shows it
  else if (openedOn.current === null) openedOn.current = useUi.getState().selectSource === 'list' && useUi.getState().hoveredId === selectedId ? selectedId : '';

  // Opening blocks the main thread for ~0.2 s (the list, the flight, the card's first render), and a swap
  // stamped inside that task is over before its first paint (audit F-05). The two layers swap on the first
  // frame that runs on time instead. Closing is light and starts at once.
  const [entered, setEntered] = useState(false);
  useEffect(() => {
    if (!open) return;
    const cancel = afterFreshFrame(() => setEntered(true));
    return () => {
      cancel();
      setEntered(false);
    };
  }, [open]);
  const swapped = open && entered;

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
    // The card is already in the DOM (AnimatePresence mounts it in this commit); preventScroll keeps the fade clean.
    // After a mouse or touch open no focus ring is painted (SPEC §2.7); after a key it is.
    const target = open ? '[data-card-back]' : '[role=listbox]';
    aside.querySelector<HTMLElement>(target)?.focus({ preventScroll: true, focusVisible: lastInputWasKey } as FocusOptions);
  }, [open]);

  const go = useCallback(
    (step: number) => {
      const f = sel.features[index + step];
      if (f) select(f.properties.id, 'list');
    },
    [sel.features, index, select],
  );

  // ← → step through the sites while a card is open, unless typing or steering the map
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest('input, textarea, select, [contenteditable], .maplibregl-canvas, [role=slider], [role=listbox]')) return;
      const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (!step) return;
      e.preventDefault();
      go(step);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, go]);

  return (
    <aside
      ref={asideRef}
      aria-label="Sites to check"
      className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-3xl border bg-paper max-lg:h-[80vh] max-lg:flex-none"
    >
      <motion.div
        inert={open}
        aria-hidden={open || undefined}
        className="absolute inset-0 flex min-h-0 flex-col"
        initial={false}
        animate={{ x: swapped && !reduce ? -28 : 0, opacity: swapped ? 0 : 1 }}
        transition={reduce ? FADE : swapped ? ENTER : LEAVE}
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
            // no slide: the row's id and area travel into place (shared elements), the rest fades in under them
            initial={{ opacity: 0 }}
            animate={{ opacity: swapped ? 1 : 0 }}
            exit={{ opacity: 0, transition: reduce ? FADE : LEAVE }}
            transition={reduce ? FADE : ENTER}
          >
            <PatchCard
              id={selectedId}
              sharedId={openedOn.current}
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
