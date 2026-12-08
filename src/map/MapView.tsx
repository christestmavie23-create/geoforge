import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import * as maplibregl from 'maplibre-gl'
import type { GeoJSONSource, Map as MLMap } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import 'maplibre-gl/dist/maplibre-gl.css'
import type { Feature, FeatureCollection, Point, Position } from 'geojson'
import type { AreaGeometry, BaseData, Layer, LinearGeometry, Territory, Unit, Water } from '../core/types'
import type { VertexAction } from '../core/vertexOps'
import { areaKm2, labelPoint } from '../geo/measure'
import { buildStyle, LAYER_GROUPS, type LayerGroup } from './style'
import { DrawController, type DrawSpec } from './draw'
import { VertexEditor } from './vertexEditor'

maplibregl.setWorkerUrl(workerUrl)

export interface MapHandle {
  fitBounds(b: [number, number, number, number]): void
  flyTo(center: [number, number], zoom?: number): void
  /** Capture PNG de la carte (pour l'export). */
  snapshot(): string | undefined
  finishDraw(): void
  undoDrawPoint(): void
}

export interface Hit {
  layer: Layer
  id: string
}

export interface MapViewProps {
  base: BaseData
  territories: Territory[]
  units: Unit[]
  water: Water[]
  level: Layer
  selection: { layer: Layer; ids: string[] }
  layers: Record<LayerGroup, boolean>
  projection: 'globe' | 'mercator'
  preview?: { geometry: AreaGeometry | LinearGeometry; color?: string; opacity?: number }[]
  /** Le prochain clic désigne un territoire (ex. pays d'accueil d'une subdivision). */
  pickTerritory?: boolean
  draw?: (DrawSpec & { freehand: boolean }) | null
  vertexTarget?: AreaGeometry | null
  onPick(hit: Hit | null, additive: boolean, lngLat: [number, number]): void
  onHover?(hit: Hit | null): void
  onDrawComplete?(coords: Position[]): void
  onDrawChange?(points: number): void
  onVertexAction?(a: VertexAction): void
  onVertexInfo?(info: { vertices: number; truncated: boolean }): void
  onViewChange?(bounds: [number, number, number, number], zoom: number): void
}

const PICK_LAYERS: Record<Layer, string[]> = {
  territory: ['territory-fill'],
  unit: ['unit-fill'],
  water: ['lake-fill', 'river-hit'],
}
const SOURCE_OF: Record<Layer, string> = { territory: 'territories', unit: 'units', water: 'water' }

function labelsOf(items: { name: string; geometry: AreaGeometry }[], bigKm2: number): FeatureCollection<Point> {
  const features: Feature<Point>[] = items.map((t) => {
    const size = areaKm2(t.geometry)
    return { type: 'Feature', properties: { name: t.name, size, big: size > bigKm2 }, geometry: { type: 'Point', coordinates: labelPoint(t.geometry) } }
  })
  return { type: 'FeatureCollection', features }
}

export const MapView = forwardRef<MapHandle, MapViewProps>(function MapView(props, ref) {
  const container = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MLMap | null>(null)
  const drawRef = useRef<DrawController | null>(null)
  const vertexRef = useRef<VertexEditor | null>(null)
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
    finishDraw() {
      drawRef.current?.finish()
    },
    undoDrawPoint() {
      drawRef.current?.undo()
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
      maxZoom: 11,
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

    let hover: Hit | null = null
    const setHover = (h: Hit | null) => {
      if (h?.id === hover?.id && h?.layer === hover?.layer) return
      if (hover) map.setFeatureState({ source: SOURCE_OF[hover.layer], id: hover.id }, { hover: false })
      hover = h
      if (h) map.setFeatureState({ source: SOURCE_OF[h.layer], id: h.id }, { hover: true })
      if (!drawRef.current?.active) map.getCanvas().style.cursor = h ? 'pointer' : ''
      propsRef.current.onHover?.(h)
    }
    const hitAt = (point: maplibregl.PointLike): Hit | null => {
      const p = propsRef.current
      const layer: Layer = p.pickTerritory ? 'territory' : p.level
      const f = map.queryRenderedFeatures(point, { layers: PICK_LAYERS[layer] })[0]
      const id = f?.properties?.id as string | undefined
      return id ? { layer, id } : null
    }
    map.on('mousemove', (e) => {
      if (drawRef.current?.active) return setHover(null)
      setHover(hitAt(e.point))
    })
    map.on('mouseout', () => setHover(null))
    map.on('click', (e) => {
      if (drawRef.current?.active) return
      if (map.queryRenderedFeatures(e.point, { layers: ['handle-vertex', 'handle-mid'] }).length) return
      const additive = e.originalEvent.shiftKey || e.originalEvent.ctrlKey || e.originalEvent.metaKey
      propsRef.current.onPick(hitAt(e.point), additive, [e.lngLat.lng, e.lngLat.lat])
    })
    const emitView = () => {
      const b = map.getBounds()
      propsRef.current.onViewChange?.([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], map.getZoom())
    }
    map.on('moveend', emitView)
    map.on('load', () => {
      ;(map.getSource('cities') as GeoJSONSource).setData(propsRef.current.base.cities)
      drawRef.current = new DrawController(map, {
        onComplete: (c) => propsRef.current.onDrawComplete?.(c),
        onChange: (n) => propsRef.current.onDrawChange?.(n),
      })
      vertexRef.current = new VertexEditor(map, {
        onAction: (a) => propsRef.current.onVertexAction?.(a),
        onInfo: (i) => propsRef.current.onVertexInfo?.(i),
      })
      setReady(true)
      emitView()
    })
    map.on('error', (e) => console.warn('[carte]', e.error?.message ?? e))
    ;(window as unknown as { __geoforgeMap?: MLMap }).__geoforgeMap = map
    return () => {
      drawRef.current?.destroy()
      vertexRef.current?.destroy()
      map.remove()
      mapRef.current = null
    }
  }, [])

  const setData = (source: string, data: FeatureCollection) => (mapRef.current?.getSource(source) as GeoJSONSource | undefined)?.setData(data)

  // Territoires + étiquettes
  useEffect(() => {
    if (!ready) return
    setData('territories', {
      type: 'FeatureCollection',
      features: props.territories.map((t) => ({ type: 'Feature', properties: { id: t.id, color: t.color }, geometry: t.geometry })),
    })
    setData('labels', labelsOf(props.territories, 400_000))
  }, [props.territories, ready])

  // Subdivisions
  useEffect(() => {
    if (!ready) return
    setData('units', {
      type: 'FeatureCollection',
      features: props.units.map((u) => ({ type: 'Feature', properties: { id: u.id, name: u.name }, geometry: u.geometry })),
    })
    setData('unitLabels', labelsOf(props.units, 50_000))
  }, [props.units, ready])

  // Eau
  useEffect(() => {
    if (!ready) return
    setData('water', {
      type: 'FeatureCollection',
      features: props.water.map((w) => ({ type: 'Feature', properties: { id: w.id, name: w.name, kind: w.kind }, geometry: w.geometry })),
    })
  }, [props.water, ready])

  // Sélection (filtres, sans renvoyer les géométries au worker)
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    const { layer, ids } = props.selection
    const f = (on: boolean) => ['in', ['get', 'id'], ['literal', on ? ids : []]] as maplibregl.FilterSpecification
    map.setFilter('territory-selected', f(layer === 'territory'))
    map.setFilter('territory-selected-halo', f(layer === 'territory'))
    map.setFilter('unit-selected', f(layer === 'unit'))
    map.setFilter('unit-selected-fill', f(layer === 'unit'))
    map.setFilter('water-selected', f(layer === 'water'))
  }, [props.selection, ready])

  // Aperçu d'une opération
  useEffect(() => {
    if (!ready) return
    setData('preview', {
      type: 'FeatureCollection',
      features: (props.preview ?? []).map((p) => ({ type: 'Feature', properties: { color: p.color, opacity: p.opacity }, geometry: p.geometry })),
    })
  }, [props.preview, ready])

  // Couches visibles ; au niveau « Subdivisions », leurs limites restent visibles.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    for (const [group, ids] of Object.entries(LAYER_GROUPS) as [LayerGroup, readonly string[]][]) {
      const on = props.layers[group] || (group === 'units' && props.level === 'unit') || (group === 'hydro' && props.level === 'water')
      for (const id of ids) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none')
    }
  }, [props.layers, props.level, ready])

  useEffect(() => {
    if (ready) mapRef.current!.setProjection({ type: props.projection })
  }, [props.projection, ready])

  // Dessin
  const drawKey = props.draw ? `${props.draw.type}-${props.draw.snap ?? ''}` : ''
  useEffect(() => {
    const d = drawRef.current
    if (!d || !ready) return
    if (props.draw) d.start(props.draw, props.draw.freehand)
    else d.stop()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawKey, ready])
  useEffect(() => {
    drawRef.current?.setFreehand(!!props.draw?.freehand)
  }, [props.draw?.freehand])

  // Édition de sommets
  useEffect(() => {
    if (ready) vertexRef.current?.setTarget(props.vertexTarget ?? null)
  }, [props.vertexTarget, ready])

  return <div ref={container} className="map" data-ready={ready ? 'true' : 'false'} />
})
