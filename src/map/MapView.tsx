import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import * as maplibregl from 'maplibre-gl'
import type { GeoJSONSource, Map as MLMap } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import 'maplibre-gl/dist/maplibre-gl.css'
import type { Feature, FeatureCollection, Point } from 'geojson'
import type { AreaGeometry, BaseData, Territory } from '../core/types'
import { areaKm2, labelPoint } from '../geo/measure'
import { buildStyle, LAYER_GROUPS, type LayerGroup } from './style'

maplibregl.setWorkerUrl(workerUrl)

export interface MapHandle {
  fitBounds(b: [number, number, number, number]): void
  flyTo(center: [number, number], zoom?: number): void
  /** Capture PNG de la carte (pour l'export). */
  snapshot(): string | undefined
}

export interface MapViewProps {
  base: BaseData
  territories: Territory[]
  selection: string[]
  layers: Record<LayerGroup, boolean>
  projection: 'globe' | 'mercator'
  preview?: { geometry: AreaGeometry; color: string }
  onSelect(id: string | null, additive: boolean): void
  onHover?(id: string | null): void
}

function toFeatures(territories: Territory[]): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: territories.map((t) => ({
      type: 'Feature',
      properties: { id: t.id, color: t.color },
      geometry: t.geometry,
    })),
  }
}

function toLabels(territories: Territory[]): FeatureCollection<Point> {
  const features: Feature<Point>[] = territories.map((t) => {
    const size = areaKm2(t.geometry)
    return {
      type: 'Feature',
      properties: { name: t.name, size, big: size > 400_000 },
      geometry: { type: 'Point', coordinates: labelPoint(t.geometry) },
    }
  })
  return { type: 'FeatureCollection', features }
}

export const MapView = forwardRef<MapHandle, MapViewProps>(function MapView(props, ref) {
  const container = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MLMap | null>(null)
  const [ready, setReady] = useState(false)
  const propsRef = useRef(props)
  propsRef.current = props

  useImperativeHandle(ref, () => ({
    fitBounds(b) {
      mapRef.current?.fitBounds(
        [
          [b[0], b[1]],
          [b[2], b[3]],
        ],
        { padding: { top: 90, bottom: 60, left: 340, right: 380 }, maxZoom: 6.5, duration: 1200 },
      )
    },
    flyTo(center, zoom = 6) {
      mapRef.current?.flyTo({ center, zoom, duration: 1400, essential: true })
    },
    snapshot() {
      return mapRef.current?.getCanvas().toDataURL('image/png')
    },
  }))

  // Création de la carte (une seule fois)
  useEffect(() => {
    if (!container.current) return
    const map = new maplibregl.Map({
      container: container.current,
      style: buildStyle(),
      center: [12, 30],
      zoom: 1.6,
      minZoom: 0.6,
      maxZoom: 10,
      attributionControl: false,
      // Maj+clic sert à la sélection multiple : on désactive le zoom par boîte (Maj+glisser).
      boxZoom: false,
      canvasContextAttributes: { preserveDrawingBuffer: true },
    })
    mapRef.current = map
    map.addControl(
      new maplibregl.AttributionControl({
        compact: true,
        customAttribution: '<a href="https://www.naturalearthdata.com" target="_blank" rel="noreferrer">Natural Earth</a>',
      }),
      'bottom-right',
    )
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right')
    map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left')

    let hoverId: string | null = null
    const setHover = (id: string | null) => {
      if (id === hoverId) return
      if (hoverId) map.setFeatureState({ source: 'territories', id: hoverId }, { hover: false })
      hoverId = id
      if (id) map.setFeatureState({ source: 'territories', id }, { hover: true })
      map.getCanvas().style.cursor = id ? 'pointer' : ''
      propsRef.current.onHover?.(id)
    }
    map.on('mousemove', 'territory-fill', (e) => setHover((e.features?.[0]?.properties?.id as string) ?? null))
    map.on('mouseleave', 'territory-fill', () => setHover(null))
    map.on('click', (e) => {
      const f = map.queryRenderedFeatures(e.point, { layers: ['territory-fill'] })[0]
      const additive = e.originalEvent.shiftKey || e.originalEvent.ctrlKey || e.originalEvent.metaKey
      propsRef.current.onSelect((f?.properties?.id as string) ?? null, additive)
    })
    map.on('load', () => {
      const { base } = propsRef.current
      ;(map.getSource('lakes') as GeoJSONSource).setData(base.lakes)
      ;(map.getSource('rivers') as GeoJSONSource).setData(base.rivers)
      ;(map.getSource('cities') as GeoJSONSource).setData(base.cities)
      setReady(true)
    })
    map.on('error', (e) => console.warn('[carte]', e.error?.message ?? e))
    ;(window as unknown as { __geoforgeMap?: MLMap }).__geoforgeMap = map
    return () => {
      map.remove()
      mapRef.current = null
    }
  }, [])

  // Territoires + étiquettes
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    ;(map.getSource('territories') as GeoJSONSource).setData(toFeatures(props.territories))
    ;(map.getSource('labels') as GeoJSONSource).setData(toLabels(props.territories))
  }, [props.territories, ready])

  // Sélection (filtre, sans renvoyer les géométries au worker)
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    const filter = ['in', ['get', 'id'], ['literal', props.selection]] as maplibregl.FilterSpecification
    map.setFilter('territory-selected', filter)
    map.setFilter('territory-selected-halo', filter)
  }, [props.selection, ready])

  // Aperçu de fusion
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    const p = props.preview
    ;(map.getSource('preview') as GeoJSONSource).setData({
      type: 'FeatureCollection',
      features: p ? [{ type: 'Feature', properties: { color: p.color }, geometry: p.geometry }] : [],
    })
  }, [props.preview, ready])

  // Couches visibles
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    for (const [group, ids] of Object.entries(LAYER_GROUPS) as [LayerGroup, readonly string[]][]) {
      for (const id of ids) map.setLayoutProperty(id, 'visibility', props.layers[group] ? 'visible' : 'none')
    }
  }, [props.layers, ready])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    map.setProjection({ type: props.projection })
  }, [props.projection, ready])

  return <div ref={container} className="map" data-ready={ready ? 'true' : 'false'} />
})
