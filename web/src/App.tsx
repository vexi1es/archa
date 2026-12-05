import { Component, useContext, useEffect, useRef, useState, type ErrorInfo, type ReactNode } from 'react';
import { AnimatePresence, motion, PresenceContext, useReducedMotion } from 'motion/react';
import { CircleAlert, RotateCw } from 'lucide-react';
import { useMeta } from '@/api/client';
import { Sidebar } from '@/components/Sidebar';
import { Button } from '@/components/ui/button';
import { DUR, EASE_EXIT, EASE_OUT, exitDur } from '@/lib/motion';
import { useRoute, type Route } from '@/lib/route';
import { afterFreshFrame, cn } from '@/lib/utils';
import { useUi } from '@/store/ui';
import MapPage from '@/views/MapPage';
import ValidationPage from '@/views/ValidationPage';
import AboutPage from '@/views/AboutPage';

type Screen = Exclude<Route, 'map'>;

export default function App() {
  const route = useRoute();
  const meta = useMeta();
  const init = useUi((s) => s.init);

  // Period defaults to every loss year the server reports.
  useEffect(() => {
    if (meta.data) init(meta.data.years.loss);
  }, [meta.data, init]);

  const onMap = route === 'map';

  return (
    <div className="flex h-dvh min-h-0 overflow-hidden bg-background max-lg:h-auto max-lg:min-h-dvh max-lg:flex-col max-lg:overflow-visible">
      <Sidebar />
      <main className="relative min-h-0 min-w-0 flex-1">
        {/* The map stays mounted (and sized) under the other screens, so the camera and tiles survive.
            `inert` keeps it out of the tab order and away from screen readers meanwhile. */}
        <div inert={!onMap} className={cn('contents', !onMap && 'max-lg:hidden')}>
          <ScreenBoundary resetKey={route}>
            <MapPage active={onMap} />
          </ScreenBoundary>
        </div>
        {/* the page elements are made here, so the sheet's own re-renders don't re-render the pages */}
        <Screens route={route} validation={<ValidationPage />} about={<AboutPage />} />
      </main>
    </div>
  );
}

/**
 * Validation and About sit on one paper sheet over the map. Every fade starts on a fresh frame (afterFreshFrame):
 * mounting a screen or waking the map blocks the main thread for 0.1–0.5 s, and a fade stamped inside that block
 * would be over before its first paint.
 */
function Screens({ route, validation, about }: { route: Route; validation: ReactNode; about: ReactNode }) {
  const open = route !== 'map';
  // the sheet keeps showing its last screen while it leaves for the map
  const [screen, setScreen] = useState<Screen>(route === 'about' ? 'about' : 'validation');
  if (route !== 'map' && route !== screen) setScreen(route);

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
        <Sheet key="sheet" screen={screen}>
          {screen === 'validation' ? validation : about}
        </Sheet>
      ) : null}
    </AnimatePresence>
  );
}

const SHEET_HIDDEN = { opacity: 0, y: 8 };
const SHEET_SHOWN = { opacity: 1, y: 0 };

function Sheet({ screen, children }: { screen: Screen; children: ReactNode }) {
  const reduce = !!useReducedMotion();
  // Open from the first render (a link straight to a screen): no fade, as AnimatePresence initial={false} intends.
  const presence = useContext(PresenceContext);
  const [shown, setShown] = useState(() => presence?.initial === false || reduce);
  useEffect(() => (shown ? undefined : afterFreshFrame(() => setShown(true))), [shown]);

  // Validation <-> About: the new screen fades in on the opaque sheet, so the map never shows through.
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
        <ScreenBoundary resetKey={screen}>{children}</ScreenBoundary>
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
