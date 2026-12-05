import { lazy, Suspense, useEffect } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useMeta } from '@/api/client';
import { Sidebar } from '@/components/Sidebar';
import { EASE_OUT } from '@/lib/motion';
import { usePermalink } from '@/lib/permalink';
import { usePassportId, useRoute } from '@/lib/route';
import { cn } from '@/lib/utils';
import { useUi } from '@/store/ui';
import MapPage from '@/views/MapPage';
import { TourPlayer } from '@/tour/TourPlayer';
// The map is the first screen; the other pages (and their sketches and charts) load when first opened.
const ValidationPage = lazy(() => import('@/views/ValidationPage'));
const AboutPage = lazy(() => import('@/views/AboutPage'));
const DataPage = lazy(() => import('@/views/DataPage'));
const PassportPage = lazy(() => import('@/views/PassportPage'));

export default function App() {
  const route = useRoute();
  const passport = usePassportId();
  const meta = useMeta();
  const init = useUi((s) => s.init);

  // Period defaults to every loss year the server reports.
  useEffect(() => {
    if (meta.data) init(meta.data.years.loss);
  }, [meta.data, init]);
  // map position, area, period and the open patch in the URL
  usePermalink(meta.data);

  const onMap = route === 'map' && !passport;

  return (
    <div className="flex h-dvh min-h-0 overflow-hidden bg-background max-lg:h-auto max-lg:min-h-dvh max-lg:flex-col max-lg:overflow-visible">
      <Sidebar />
      <main className="relative min-h-0 min-w-0 flex-1">
        {/* The map stays mounted (and sized) under the other screens, so the camera and tiles survive.
            `inert` keeps it out of the tab order and away from screen readers meanwhile. */}
        <div inert={!onMap} className={cn('contents', !onMap && 'max-lg:hidden')}>
          <MapPage active={onMap} />
        </div>
        <AnimatePresence initial={false}>
          {!onMap ? (
            <motion.div
              key={passport ? `passport-${passport}` : route}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.24, ease: EASE_OUT }}
              className="absolute inset-0 z-20 overflow-y-auto bg-background max-lg:static max-lg:overflow-visible"
            >
              <Suspense fallback={null}>
                {passport ? (
                  <PassportPage id={passport} />
                ) : route === 'validation' ? (
                  <ValidationPage />
                ) : route === 'data' ? (
                  <DataPage />
                ) : (
                  <AboutPage />
                )}
              </Suspense>
            </motion.div>
          ) : null}
        </AnimatePresence>
      </main>
      <TourPlayer />
    </div>
  );
}
