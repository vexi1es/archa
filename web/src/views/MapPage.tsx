// Map screen (brief §3.1): left panel (summary, filters, layers) | map | right panel (Loss sites + card).
import { AnimatePresence, motion } from 'motion/react';
import { ExportDialog } from '@/components/ExportDialog';
import { Filters } from '@/components/Filters';
import { LayerToggles } from '@/components/LayerToggles';
import { LossSitesList } from '@/components/LossSitesList';
import { PatchCard } from '@/components/PatchCard';
import { Summary } from '@/components/Summary';
import { DrawController } from '@/map/DrawController';
import { MapView } from '@/map/MapView';
import { DUR, EASE_OUT } from '@/lib/motion';
import { useUi } from '@/store/ui';

export default function MapPage({ active }: { active: boolean }) {
  const selectedId = useUi((s) => s.selectedId);
  const select = useUi((s) => s.select);

  return (
    <div className="absolute inset-0 flex flex-col max-lg:static lg:grid lg:grid-cols-[300px_minmax(0,1fr)_360px] 2xl:grid-cols-[340px_minmax(0,1fr)_420px]">
      <aside
        aria-label="Summary, filters and layers"
        className="order-3 flex min-h-0 flex-col gap-1 overflow-y-auto border-r bg-background px-4 pt-4 pb-10 lg:order-none"
      >
        <Summary />
        <Filters />
        <LayerToggles />
      </aside>

      <section aria-label="Map" className="relative order-1 h-[62vh] min-h-0 lg:order-none lg:h-auto">
        <MapView active={active} />
        <DrawController />
      </section>

      <aside
        aria-label="Loss sites"
        className="order-2 flex min-h-0 flex-col border-l bg-background max-lg:h-[80vh] lg:order-none"
      >
        <div className="flex min-h-0 flex-1 flex-col">
          <LossSitesList />
        </div>
        <AnimatePresence initial={false}>
          {selectedId ? (
            <motion.div
              key="card"
              initial={{ height: '0%', opacity: 0 }}
              animate={{ height: '68%', opacity: 1 }}
              exit={{ height: '0%', opacity: 0 }}
              transition={{ duration: DUR.panel, ease: EASE_OUT }}
              className="min-h-0 shrink-0 overflow-hidden border-t bg-panel"
            >
              <PatchCard id={selectedId} onClose={() => select(null)} />
            </motion.div>
          ) : null}
        </AnimatePresence>
      </aside>

      <ExportDialog />
    </div>
  );
}
