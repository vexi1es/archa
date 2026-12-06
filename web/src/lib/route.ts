// The screens on the URL hash: #/map, #/validation, #/data, #/about and #/site/<id>/passport (brief v1.1 §2),
// so FastAPI only has to serve index.html. No hash, "#/" or anything unknown is the map; an unknown address is
// also rewritten to "#/map" (useRouteFallback), so the URL says what the screen shows.
import { useEffect, useSyncExternalStore } from 'react';

export type Route = 'map' | 'validation' | 'data' | 'about';
export const ROUTES: { id: Route; label: string; hash: string }[] = [
  { id: 'map', label: 'Map', hash: '#/map' },
  { id: 'validation', label: 'Validation', hash: '#/validation' },
  { id: 'data', label: 'Data', hash: '#/data' },
  { id: 'about', label: 'About', hash: '#/about' },
];

function current(): Route {
  const h = window.location.hash.replace(/^#\/?/, '').replace(/[/?].*$/, '');
  return h === 'validation' || h === 'about' || h === 'data' ? h : 'map';
}

function subscribe(cb: () => void) {
  window.addEventListener('hashchange', cb);
  return () => window.removeEventListener('hashchange', cb);
}

export function useRoute(): Route {
  return useSyncExternalStore(subscribe, current, () => 'map');
}

/** "#/site/BOS-2019-0006/passport": the printable passport of one site, or null. */
function passportId(): string | null {
  const m = /^#\/site\/([^/?]+)\/passport/.exec(window.location.hash);
  return m ? decodeURIComponent(m[1]) : null;
}

export function usePassportId(): string | null {
  return useSyncExternalStore(subscribe, passportId, () => null);
}

/** An old or mistyped address ("#/sites", "#/site/X", "#foo") shows the map: say so in the URL too. Replaced, not
 *  pushed, so Back works as before, and the permalink (which writes only on "#/map") keeps the map's state again. */
function fixUnknownHash(): void {
  const page = window.location.hash.replace(/^#\/?/, '').replace(/[/?].*$/, '');
  if (page === '' || page === 'map' || page === 'validation' || page === 'data' || page === 'about') return;
  if (passportId()) return;
  window.history.replaceState(window.history.state, '', '#/map');
}

/** Once in the app shell: unknown addresses fall back to the map, now and on every hash change. */
export function useRouteFallback(): void {
  useEffect(() => {
    fixUnknownHash();
    window.addEventListener('hashchange', fixUnknownHash);
    return () => window.removeEventListener('hashchange', fixUnknownHash);
  }, []);
}

export function navigate(route: Route): void {
  const r = ROUTES.find((x) => x.id === route);
  if (r && window.location.hash !== r.hash) window.location.hash = r.hash;
}
