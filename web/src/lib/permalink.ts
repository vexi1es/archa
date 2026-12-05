// Deep links (brief §3.1): the Map screen's state lives in the URL hash after the route, so a link reopens the
// same view: #/map?area=district:Bostanlyk&years=2021-2025&patch=BOS-2019-0006&at=70.02,41.55,13.2
//   area    district:<name> or protected_area:<name> (drawn areas and map views are not kept)
//   years   loss years from–to
//   patch   the open patch card
//   at      map centre lon,lat and zoom (left out while a patch is open: the map frames the patch)
// Read once when meta has arrived; written back with replaceState, so the history does not fill up.
import { useEffect, useRef } from 'react';
import type { Meta } from '@/api/types';
import { featureNames } from '@/lib/select';
import { useMapStore } from '@/map/mapRef';
import { useUi } from '@/store/ui';

interface Link {
  area: { type: 'district' | 'protected_area'; name: string } | null;
  years: { from: number; to: number } | null;
  patch: string | null;
  at: { lon: number; lat: number; zoom: number } | null;
}

function params(): URLSearchParams {
  const h = window.location.hash;
  const q = h.indexOf('?');
  return new URLSearchParams(q >= 0 ? h.slice(q + 1) : '');
}

const onMap = () => /^#\/?(map)?(\?|$)/.test(window.location.hash) || window.location.hash === '';

function read(meta: Meta): Link {
  const p = params();
  let area: Link['area'] = null;
  const a = /^(district|protected_area):(.+)$/.exec(p.get('area') ?? '');
  if (a) {
    const type = a[1] as 'district' | 'protected_area';
    const names = featureNames(type === 'district' ? meta.districts : meta.protected_areas);
    if (names.includes(a[2])) area = { type, name: a[2] };
  }
  let years: Link['years'] = null;
  const y = /^(\d{4})(?:-(\d{4}))?$/.exec(p.get('years') ?? '');
  if (y) {
    const lo = Math.min(...meta.years.loss);
    const hi = Math.max(...meta.years.loss);
    const from = Math.max(lo, Number(y[1]));
    const to = Math.min(hi, Number(y[2] ?? y[1]));
    if (from <= to) years = { from, to };
  }
  const at = (p.get('at') ?? '').split(',').map(Number);
  return {
    area,
    years,
    patch: p.get('patch') || null,
    at: at.length === 3 && at.every(Number.isFinite) ? { lon: at[0], lat: at[1], zoom: at[2] } : null,
  };
}

function write(): void {
  if (!onMap()) return;
  const s = useUi.getState();
  const map = useMapStore.getState().map;
  const p = new URLSearchParams();
  if (s.area && (s.area.type === 'district' || s.area.type === 'protected_area')) p.set('area', `${s.area.type}:${s.area.name}`);
  p.set('years', s.period.from === s.period.to ? String(s.period.from) : `${s.period.from}-${s.period.to}`);
  if (s.selectedId) p.set('patch', s.selectedId);
  else if (map) {
    const c = map.getCenter();
    p.set('at', `${c.lng.toFixed(4)},${c.lat.toFixed(4)},${map.getZoom().toFixed(1)}`);
  }
  const hash = `#/map?${p.toString().replace(/%3A/g, ':').replace(/%2C/g, ',')}`;
  if (window.location.hash !== hash) window.history.replaceState(null, '', hash);
}

/** Applies the link once (after meta and the period default), then keeps the URL in step with the map. */
export function usePermalink(meta: Meta | undefined): void {
  const applied = useRef(false);
  const ready = useMapStore((s) => s.ready);

  useEffect(() => {
    if (!meta || !ready || applied.current) return;
    applied.current = true;
    const link = read(meta);
    const ui = useUi.getState();
    if (link.area) ui.setArea(link.area);
    if (link.years) ui.setPeriod(link.years);
    if (link.patch) ui.select(link.patch, 'list'); // 'list': the map flies to it
    else if (link.at) {
      const map = useMapStore.getState().map;
      // after the area's own framing, which runs in the same tick
      setTimeout(() => map?.jumpTo({ center: [link.at!.lon, link.at!.lat], zoom: link.at!.zoom }), 0);
    }
  }, [meta, ready]);

  useEffect(() => {
    if (!ready) return;
    let t = 0;
    const later = () => {
      window.clearTimeout(t);
      t = window.setTimeout(write, 250);
    };
    const unsub = useUi.subscribe((s, p) => {
      if (s.area !== p.area || s.period !== p.period || s.selectedId !== p.selectedId) later();
    });
    const map = useMapStore.getState().map;
    map?.on('moveend', later);
    window.addEventListener('hashchange', later);
    return () => {
      window.clearTimeout(t);
      unsub();
      map?.off('moveend', later);
      window.removeEventListener('hashchange', later);
    };
  }, [ready]);
}
