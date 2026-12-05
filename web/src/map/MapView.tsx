import { useEffect, useRef } from 'react'
import * as maplibregl from 'maplibre-gl'
import type { ExpressionSpecification, GeoJSONSource, MapLayerMouseEvent } from 'maplibre-gl'
import { TerraDraw, TerraDrawPolygonMode } from 'terra-draw'
import { TerraDrawMapLibreGLAdapter } from 'terra-draw-maplibre-gl-adapter'
import type { Polygon } from 'geojson'
import bbox from '@turf/bbox'
import type { Meta, PatchCollection } from '../api/types'
import type { FeatureCollection, Point } from 'geojson'
import { useStore } from '../store'
import { CAUSE_COLOR, YEAR_COLORS } from '../lib/format'

const RASTERS = ['truecolor_2018', 'truecolor_2025', 'forest_2018', 'forest_2025', 'dndvi_2018_2025', 'loss_2018_2025', 'loss_improved', 'loss_v3', 'hansen_loss']
const abs = (u: string) => new URL(u, window.location.origin).href.replace(/%7B/g, '{').replace(/%7D/g, '}')

const yearColor: ExpressionSpecification = [
  'match', ['get', 'year'],
  ...Object.entries(YEAR_COLORS).flatMap(([y, c]) => [Number(y), c]),
  '#C8F36A',
] as unknown as ExpressionSpecification
const causeColor: ExpressionSpecification = [
  'match', ['get', 'presumed_cause'],
  'logging', CAUSE_COLOR.logging, 'fire', CAUSE_COLOR.fire, 'natural_degradation', CAUSE_COLOR.natural_degradation,
  '#C8F36A',
] as unknown as ExpressionSpecification

// one point per patch (bbox centre) so the small patches stay visible when a whole district is on screen
function centres(fc: PatchCollection): FeatureCollection<Point> {
  return {
    type: 'FeatureCollection',
    features: fc.features.map((f) => {
      const [w, s, e, n] = bbox(f)
      return { type: 'Feature', properties: f.properties, geometry: { type: 'Point', coordinates: [(w + e) / 2, (s + n) / 2] } }
    }),
  }
}

const POINT_MAXZOOM = 12.5

interface Props {
  meta: Meta
  patches: PatchCollection
}

export default function MapView({ meta, patches }: Props) {
  const el = useRef<HTMLDivElement>(null)
  const mapRef = useRef<maplibregl.Map | null>(null)
  const drawRef = useRef<TerraDraw | null>(null)
  const readyRef = useRef(false)
  const pendingRef = useRef<((m: maplibregl.Map) => void)[]>([])
  const { from, to, causes, colorBy, layers, background, selectedId, drawing, area } = useStore()
  const select = useStore((s) => s.select)

  // create the map once
  useEffect(() => {
    if (!el.current) return
    const map = new maplibregl.Map({
      container: el.current,
      style: { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#0B0D0C' } }] },
      center: [69.95, 41.6],
      zoom: 9.2,
      attributionControl: { compact: true },
    })
    mapRef.current = map
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right')
    map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-right')
    map.on('load', () => {
      for (const id of RASTERS) {
        const info = meta.layers.find((l) => l.id === id)
        if (!info) continue
        map.addSource(id, { type: 'raster', tiles: [abs(info.tiles)], tileSize: info.tileSize, minzoom: info.minzoom, maxzoom: info.maxzoom, bounds: info.bounds, attribution: info.attribution })
        map.addLayer({ id, type: 'raster', source: id, layout: { visibility: 'none' }, paint: { 'raster-resampling': 'nearest', 'raster-opacity': id.startsWith('truecolor') ? 1 : 0.85 } })
      }
      map.addSource('protected', { type: 'geojson', data: meta.protected_areas })
      map.addLayer({ id: 'protected-line', type: 'line', source: 'protected', paint: { 'line-color': '#DCE3DA', 'line-width': 1, 'line-dasharray': [2, 2], 'line-opacity': 0.7 } })
      const home = meta.districts.features.find((f) => f.properties.name === 'Bostanlyk')
      if (home) {
        const [w, s, e, n] = bbox(home)
        map.fitBounds([w, s, e, n], { padding: 30, duration: 0 })
      }
      map.addSource('districts', { type: 'geojson', data: meta.districts })
      map.addLayer({ id: 'districts-line', type: 'line', source: 'districts', paint: { 'line-color': '#F2F3EE', 'line-width': 1.6 } })
      map.addSource('patches', { type: 'geojson', data: patches, promoteId: 'id' })
      map.addSource('patch-points', { type: 'geojson', data: centres(patches) })
      map.addLayer({
        id: 'patches-pts', type: 'circle', source: 'patch-points', maxzoom: POINT_MAXZOOM,
        paint: {
          'circle-color': yearColor,
          'circle-radius': ['interpolate', ['linear'], ['sqrt', ['get', 'area']], 0.3, 3.5, 3, 9],
          'circle-stroke-color': '#0B0D0C', 'circle-stroke-width': 1.2, 'circle-opacity': 0.95,
        },
      })
      map.addLayer({ id: 'patches-fill', type: 'fill', source: 'patches', paint: { 'fill-color': yearColor, 'fill-opacity': 0.55 } })
      map.addLayer({ id: 'patches-line', type: 'line', source: 'patches', paint: { 'line-color': yearColor, 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.6, 14, 2] } })
      map.addLayer({ id: 'patches-sel', type: 'line', source: 'patches', filter: ['==', ['get', 'id'], ''], paint: { 'line-color': '#C8F36A', 'line-width': 3.5 } })
      map.addSource('area', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
      map.addLayer({ id: 'area-line', type: 'line', source: 'area', paint: { 'line-color': '#C8F36A', 'line-width': 2, 'line-dasharray': [3, 2] } })
      for (const layer of ['patches-fill', 'patches-pts']) {
        map.on('click', layer, (e: MapLayerMouseEvent) => {
          const id = e.features?.[0]?.properties?.id as string | undefined
          if (id && !useStore.getState().drawing) select(id)
        })
        map.on('mouseenter', layer, () => (map.getCanvas().style.cursor = 'pointer'))
        map.on('mouseleave', layer, () => (map.getCanvas().style.cursor = ''))
      }
      const draw = new TerraDraw({ adapter: new TerraDrawMapLibreGLAdapter({ map }), modes: [new TerraDrawPolygonMode()] })
      draw.on('finish', (id) => {
        const f = draw.getSnapshotFeature(id)
        if (f && f.geometry.type === 'Polygon') {
          useStore.getState().setArea({ type: 'polygon', geometry: f.geometry as Polygon })
        }
        draw.clear()
        draw.setMode('static')
        useStore.getState().setDrawing(false)
      })
      drawRef.current = draw
      readyRef.current = true
      pendingRef.current.splice(0).forEach((fn) => fn(map))
    })
    return () => {
      readyRef.current = false
      drawRef.current?.stop()
      map.remove()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // run fn now if the map is ready, otherwise when it becomes ready
  const whenReady = (fn: (m: maplibregl.Map) => void) => {
    const map = mapRef.current
    if (!map) return
    if (readyRef.current) fn(map)
    else pendingRef.current.push(fn)
  }

  useEffect(
    () =>
      whenReady((map) => {
        ;(map.getSource('patches') as GeoJSONSource).setData(patches)
        ;(map.getSource('patch-points') as GeoJSONSource).setData(centres(patches))
      }),
    [patches],
  )

  useEffect(
    () =>
      whenReady((map) => {
        const f = ['all', ['>=', ['get', 'year'], from], ['<=', ['get', 'year'], to], ['in', ['get', 'presumed_cause'], ['literal', causes]]] as unknown as ExpressionSpecification
        map.setFilter('patches-fill', f)
        map.setFilter('patches-line', f)
        map.setFilter('patches-pts', f)
      }),
    [from, to, causes],
  )

  useEffect(
    () =>
      whenReady((map) => {
        const c = colorBy === 'year' ? yearColor : causeColor
        map.setPaintProperty('patches-fill', 'fill-color', c)
        map.setPaintProperty('patches-line', 'line-color', c)
        map.setPaintProperty('patches-pts', 'circle-color', c)
      }),
    [colorBy],
  )

  useEffect(
    () =>
      whenReady((map) => {
        for (const id of RASTERS) {
          if (!map.getLayer(id)) continue
          const on = id.startsWith('truecolor') ? id === background : !!layers[id]
          map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none')
        }
      }),
    [layers, background],
  )

  // highlight and fly to the selected patch
  useEffect(
    () =>
      whenReady((map) => {
        map.setFilter('patches-sel', ['==', ['get', 'id'], selectedId ?? ''])
        if (!selectedId) return
        const f = patches.features.find((p) => p.properties.id === selectedId)
        if (!f) return
        const [w, s, e, n] = bbox(f)
        map.fitBounds([w, s, e, n], { padding: 160, maxZoom: 15.5, duration: 600 })
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selectedId],
  )

  // drawn or chosen area outline
  useEffect(
    () =>
      whenReady((map) => {
        let data: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] }
        if (area.type === 'polygon') data = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: area.geometry }] }
        if (area.type === 'district' || area.type === 'protected_area') {
          const fc = area.type === 'district' ? meta.districts : meta.protected_areas
          const f = fc.features.find((x) => x.properties.name === area.name)
          if (f) {
            data = { type: 'FeatureCollection', features: [f] }
            const [w, s, e, n] = bbox(f)
            map.fitBounds([w, s, e, n], { padding: 40, duration: 600 })
          }
        }
        ;(map.getSource('area') as GeoJSONSource).setData(data)
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [area],
  )

  useEffect(
    () =>
      whenReady(() => {
        const draw = drawRef.current
        if (!draw) return
        if (drawing) {
          if (!draw.enabled) draw.start()
          draw.setMode('polygon')
        } else if (draw.enabled) {
          draw.setMode('static')
        }
      }),
    [drawing],
  )

  return <div ref={el} className="map" />
}
