// Data credits for the About screen: meta.attribution, then each layer's attribution, deduplicated,
// then the boundaries line. Attributions may carry HTML (MapLibre style); only their text is shown.
import type { Meta } from '@/api/types';

export const OSM_BOUNDARIES = 'Boundaries © OpenStreetMap contributors (ODbL), approximate';

function plainText(s: string): string {
  const text = /[<&]/.test(s) ? (new DOMParser().parseFromString(s, 'text/html').body.textContent ?? '') : s;
  return text.replace(/\s+/g, ' ').trim();
}

/** Credits reported by the server, in order, without duplicates (case-insensitive). */
export function serverCredits(meta: Pick<Meta, 'attribution' | 'layers'> | null | undefined): string[] {
  const fromMeta = meta && Array.isArray(meta.attribution) ? meta.attribution : [];
  const fromLayers = meta && Array.isArray(meta.layers) ? meta.layers.map((l) => l?.attribution) : [];
  const seen = new Set<string>([OSM_BOUNDARIES.toLowerCase()]);
  const out: string[] = [];
  for (const raw of [...fromMeta, ...fromLayers]) {
    if (typeof raw !== 'string') continue;
    const text = plainText(raw);
    const key = text.toLowerCase();
    if (!text || seen.has(key)) continue;
    seen.add(key);
    out.push(text);
  }
  return out;
}
