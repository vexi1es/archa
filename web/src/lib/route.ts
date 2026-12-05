// Three screens (decision D33) on the URL hash, so FastAPI only has to serve index.html.
import { useSyncExternalStore } from 'react';

export type Route = 'map' | 'validation' | 'about';
export const ROUTES: { id: Route; label: string; hash: string }[] = [
  { id: 'map', label: 'Map', hash: '#/' },
  { id: 'validation', label: 'Validation', hash: '#/validation' },
  { id: 'about', label: 'About', hash: '#/about' },
];

function current(): Route {
  const h = window.location.hash.replace(/^#\/?/, '');
  return h === 'validation' || h === 'about' ? h : 'map';
}

function subscribe(cb: () => void) {
  window.addEventListener('hashchange', cb);
  return () => window.removeEventListener('hashchange', cb);
}

export function useRoute(): Route {
  return useSyncExternalStore(subscribe, current, () => 'map');
}

export function navigate(route: Route): void {
  const r = ROUTES.find((x) => x.id === route);
  if (r && window.location.hash !== r.hash) window.location.hash = r.hash;
}
