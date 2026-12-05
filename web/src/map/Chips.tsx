import { useEffect, useRef } from 'react'
import * as maplibregl from 'maplibre-gl'
import type { GeoJSONSource } from 'maplibre-gl'
import bbox from '@turf/bbox'
import type { Meta, PatchFeature } from '../api/types'

const abs = (u: string) => new URL(u, window.location.origin).href.replace(/%7B/g, '{').replace(/%7D/g, '}')

/** One small non-interactive map: true colour of one summer, integer zoom, no smoothing, patch outline on top. */
function Chip({ meta, feature, layer, label }: { meta: Meta; feature: PatchFeature; layer: string; label: string }) {
  const el = useRef<HTMLDivElement>(null)
  const mapRef = useRef<maplibregl.Map | null>(null)

  useEffect(() => {
    if (!el.current) return
    const info = meta.layers.find((l) => l.id === layer)
    const map = new maplibregl.Map({
      container: el.current,
      interactive: false,
      attributionControl: false,
      style: {
        version: 8,
        sources: info ? { img: { type: 'raster', tiles: [abs(info.tiles)], tileSize: info.tileSize, maxzoom: info.maxzoom } } : {},
        layers: [
          { id: 'bg', type: 'background', paint: { 'background-color': '#000' } },
          ...(info ? [{ id: 'img', type: 'raster' as const, source: 'img', paint: { 'raster-resampling': 'nearest' as const } }] : []),
        ],
      },
    })
    map.on('load', () => {
      map.addSource('outline', { type: 'geojson', data: feature })
      map.addLayer({ id: 'outline', type: 'line', source: 'outline', paint: { 'line-color': '#C8F36A', 'line-width': 2 } })
    })
    mapRef.current = map
    return () => map.remove()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layer])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const fit = () => {
      const [w, s, e, n] = bbox(feature)
      const cam = map.cameraForBounds([w, s, e, n], { padding: 28 })
      if (cam) map.jumpTo({ center: cam.center, zoom: Math.min(16, Math.floor(cam.zoom ?? 14)) })
      const src = map.getSource('outline') as GeoJSONSource | undefined
      src?.setData(feature)
    }
    if (map.loaded()) fit()
    else map.once('load', fit)
  }, [feature])

  return (
    <div className="chip">
      <span className="lbl mono">{label}</span>
      <div ref={el} style={{ position: 'absolute', inset: 0 }} />
    </div>
  )
}

export default function Chips({ meta, feature }: { meta: Meta; feature: PatchFeature }) {
  return (
    <div>
      <div className="chips">
        <Chip meta={meta} feature={feature} layer="truecolor_2018" label="Summer 2018" />
        <Chip meta={meta} feature={feature} layer="truecolor_2025" label="Summer 2025" />
      </div>
      <div className="caption">Sentinel-2 {meta.sensor.level}, Jul–Aug 2018 / 2025</div>
    </div>
  )
}
