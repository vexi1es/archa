import { Component, lazy, Suspense, useContext, useEffect, useMemo, useRef, useState, type ErrorInfo, type ReactNode } from 'react';
import { AnimatePresence, motion, PresenceContext, useReducedMotion } from 'motion/react';
import { CircleAlert, RotateCw } from 'lucide-react';
import { useMeta } from '@/api/client';
import { Sidebar } from '@/components/Sidebar';
import { Button } from '@/components/ui/button';
import { DUR, EASE_EXIT, EASE_OUT, exitDur } from '@/lib/motion';
import { usePermalink } from '@/lib/permalink';
import { usePassportId, useRoute, useRouteFallback } from '@/lib/route';
import { afterFreshFrame, cn } from '@/lib/utils';
import { useUi } from '@/store/ui';
import MapPage from '@/views/MapPage';
import { TourPlayer } from '@/tour/TourPlayer';
// The map is the first screen; the other pages (and their sketches and charts) load when first opened,
// or before that in idle time once the map is up (preloadPages).
const loadValidation = () => import('@/views/ValidationPage');
const loadAbout = () => import('@/views/AboutPage');
const loadData = () => import('@/views/DataPage');
const loadPassport = () => import('@/views/PassportPage');
const ValidationPage = lazy(loadValidation);
const AboutPage = lazy(loadAbout);
const DataPage = lazy(loadData);
const PassportPage = lazy(loadPassport);

/** Fetches the other pages in idle time, so the first visit to one never fades in an empty sheet. */
function preloadPages(): () => void {
  const run = () => {
    for (const load of [loadValidation, loadAbout, loadData, loadPassport]) load().catch(() => undefined);
  };
  // Safari has no requestIdleCallback: a timer after the first screen instead
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(run, { timeout: 5000 });
    return () => window.cancelIdleCallback(id);
  }
  const t = window.setTimeout(run, 2500);
  return () => window.clearTimeout(t);
}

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
  useRouteFallback();
  useEffect(() => preloadPages(), []);

  const onMap = route === 'map' && !passport;
  // what the paper sheet over the map shows: a site passport or a page; null is the map itself
  const screen = passport ? `passport:${passport}` : onMap ? null : route;

  return (
    <div className="flex h-dvh min-h-0 overflow-hidden bg-background max-lg:h-auto max-lg:min-h-dvh max-lg:flex-col max-lg:overflow-visible">
      <SkipLink />
      <Sidebar />
      {/* the skip link's target: focusable from code only, and no ring around the whole screen */}
      <main id="content" tabIndex={-1} className="relative min-h-0 min-w-0 flex-1 outline-none">
        {/* The map stays mounted (and sized) under the other screens, so the camera and tiles survive.
            `inert` keeps it out of the tab order and away from screen readers meanwhile. */}
        <div inert={!onMap} className={cn('contents', !onMap && 'max-lg:hidden')}>
          <ScreenBoundary resetKey={route}>
            <MapPage active={onMap} />
          </ScreenBoundary>
        </div>
        <Screens screen={screen} />
      </main>
      <TourPlayer />
    </div>
  );
}

/**
 * "Skip to content" for keyboard users: hidden until focused, the first stop of the Tab order. The hash is the route
 * here, so it must not follow "#content" (that would open the map): it moves focus to <main> instead, and the next
 * Tab lands on the screen's first control (the map is `inert` under a page, so a page gets it).
 */
function SkipLink() {
  return (
    <a
      href="#content"
      onClick={(e) => {
        e.preventDefault();
        document.getElementById('content')?.focus();
      }}
      className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:inline-flex focus:h-9 focus:items-center focus:rounded-full focus:bg-accent focus:px-4 focus:text-body focus:font-semibold focus:text-ink focus:outline-2 focus:outline-offset-2 focus:outline-on-forest"
    >
      Skip to content
    </a>
  );
}

/** The page of one screen ("validation", "data", "about" or "passport:<site id>"). */
function pageFor(screen: string): ReactNode {
  if (screen.startsWith('passport:')) return <PassportPage id={screen.slice('passport:'.length)} />;
  if (screen === 'validation') return <ValidationPage />;
  if (screen === 'data') return <DataPage />;
  return <AboutPage />;
}

/**
 * The pages and the site passport sit on one paper sheet over the map. Every fade starts on a fresh frame
 * (afterFreshFrame): mounting a screen or waking the map blocks the main thread for 0.1–0.5 s, and a fade stamped
 * inside that block would be over before its first paint.
 */
function Screens({ screen }: { screen: string | null }) {
  const open = screen !== null;
  // the sheet keeps showing its last screen while it leaves for the map
  const [last, setLast] = useState(screen ?? 'validation');
  if (screen !== null && screen !== last) setLast(screen);
  // made once per screen, so the sheet's own re-renders (its fades) don't re-render the page
  const page = useMemo(() => pageFor(last), [last]);

  // Leaving for the map: the map wakes up under the still-opaque sheet, and the fade-out starts a fresh frame later.
  const [wasOpen, setWasOpen] = useState(open);
  const [leaving, setLeaving] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    setLeaving(!open);
  }
  useEffect(() => (leaving ? afterFreshFrame(() => setLeaving(false)) : undefined), [leaving]);

  return (
    <AnimatePresence initial={false}>
      {open || leaving ? (
        <Sheet key="sheet" screen={last}>
          {page}
        </Sheet>
      ) : null}
    </AnimatePresence>
  );
}

const SHEET_HIDDEN = { opacity: 0, y: 8 };
const SHEET_SHOWN = { opacity: 1, y: 0 };

function Sheet({ screen, children }: { screen: string; children: ReactNode }) {
  const reduce = !!useReducedMotion();
  // Open from the first render (a link straight to a screen): no fade, as AnimatePresence initial={false} intends.
  const presence = useContext(PresenceContext);
  const [shown, setShown] = useState(() => presence?.initial === false || reduce);
  useEffect(() => (shown ? undefined : afterFreshFrame(() => setShown(true))), [shown]);

  // One screen to another: the new one fades in on the opaque sheet, so the map never shows through.
  const last = useRef(screen);
  const swapped = last.current !== screen;
  useEffect(() => {
    last.current = screen;
  }, [screen]);

  return (
    <motion.div
      // a screen arrives in one calm sheet beat and leaves ~30% faster, without the rise;
      // it mounts as `animate` says (hidden until the fresh frame, or already shown)
      initial={false}
      animate={shown ? SHEET_SHOWN : SHEET_HIDDEN}
      transition={reduce ? { duration: 0 } : { duration: DUR.sheet, ease: EASE_OUT }}
      exit={{ opacity: 0, transition: reduce ? { duration: 0 } : { duration: exitDur(DUR.sheet), ease: EASE_EXIT } }}
      className="absolute inset-0 z-20 overflow-y-auto bg-background max-lg:static max-lg:overflow-visible"
    >
      <ScreenFade key={screen} fade={swapped && shown && !reduce}>
        <ScreenBoundary resetKey={screen}>
          <Suspense fallback={null}>{children}</Suspense>
        </ScreenBoundary>
      </ScreenFade>
    </motion.div>
  );
}

/**
 * Keeps a crash inside one screen from blanking the shell and the navigation. The details go to the console only;
 * the screen says it in plain words. A new `resetKey` (another screen picked) tries the screen again.
 */
class ScreenBoundary extends Component<{ resetKey: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error('Archa: a screen failed to render.', error, info.componentStack);
  }

  componentDidUpdate(prev: { resetKey: string }) {
    if (this.state.failed && prev.resetKey !== this.props.resetKey) this.setState({ failed: false });
  }

  render() {
    return this.state.failed ? <ScreenError /> : this.props.children;
  }
}

function ScreenError() {
  return (
    <div
      role="alert"
      className="absolute inset-0 grid place-items-center bg-background p-8 max-lg:static max-lg:min-h-[60vh]"
    >
      <div className="flex max-w-[30rem] items-start gap-3">
        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-destructive/10 text-destructive" aria-hidden>
          <CircleAlert className="size-4" strokeWidth={2.25} />
        </span>
        <div className="min-w-0 flex-1 pt-0.5">
          <p className="text-[15px] leading-6 font-bold text-ink">This screen hit an error.</p>
          <p className="mt-0.5 text-[13.5px] leading-5 text-ink-2">Reload the page to try again.</p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => window.location.reload()}
            className="mt-3 h-8 rounded-full border-ink/20 bg-paper px-3.5 text-[13px] font-bold text-ink duration-(--duration-hover) hover:border-ink/30 hover:bg-sage"
          >
            <RotateCw aria-hidden />
            Reload
          </Button>
        </div>
      </div>
    </div>
  );
}

/** One screen's content; after a swap it fades in once a fresh frame has come. */
function ScreenFade({ fade, children }: { fade: boolean; children: ReactNode }) {
  const [visible, setVisible] = useState(!fade);
  useEffect(() => (visible ? undefined : afterFreshFrame(() => setVisible(true))), [visible]);
  return (
    <motion.div
      className="h-full"
      initial={false}
      animate={{ opacity: visible ? 1 : 0 }}
      transition={{ duration: DUR.sheet, ease: EASE_OUT }}
    >
      {children}
    </motion.div>
  );
}
