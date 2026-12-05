// Three screens (decision D33) on the URL hash: #/map, #/validation, #/about (brief v1.1 §2), so FastAPI only
// has to serve index.html. No hash, "#/" or anything unknown is the map.
import { useSyncExternalStore } from 'react';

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

export function navigate(route: Route): void {
  const r = ROUTES.find((x) => x.id === route);
  if (r && window.location.hash !== r.hash) window.location.hash = r.hash;
}
