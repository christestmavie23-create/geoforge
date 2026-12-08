import type { GeoJSONSource, Map as MLMap, MapLayerMouseEvent, MapMouseEvent } from 'maplibre-gl'
import type { Feature, Position } from 'geojson'
import type { AreaGeometry } from '../core/types'
import type { VertexAction } from '../core/vertexOps'
import { handlesOf, insertVertexIn, moveVertexIn } from '../geo/vertices'

interface Callbacks {
  onAction(a: VertexAction): void
  onInfo(info: { vertices: number; truncated: boolean }): void
}

const MAX_HANDLES = 3000

/**
 * Poignées d'édition : sommets (déplacer ; clic droit ou Alt+clic pour supprimer) et milieux
 * d'arêtes (tirer pour insérer un sommet). Les coordonnées exactes sont conservées en mémoire :
 * celles renvoyées par la carte sont arrondies par le tuilage.
 */
export class VertexEditor {
  private geometry: AreaGeometry | null = null
  private vertices: Position[] = []
  private mids: { a: Position; b: Position; at: Position }[] = []
  private drag: { kind: 'v'; i: number } | { kind: 'm'; i: number } | null = null

  constructor(
    private map: MLMap,
    private cb: Callbacks,
  ) {
    map.on('mousedown', 'handle-vertex', this.onDownVertex)
    map.on('mousedown', 'handle-mid', this.onDownMid)
    map.on('contextmenu', 'handle-vertex', this.onDelete)
    map.on('mouseenter', 'handle-vertex', this.onEnter)
    map.on('mouseenter', 'handle-mid', this.onEnter)
    map.on('mouseleave', 'handle-vertex', this.onLeave)
    map.on('mouseleave', 'handle-mid', this.onLeave)
    map.on('mousemove', this.onMove)
    map.on('mouseup', this.onUp)
    map.on('moveend', this.refresh)
  }

  setTarget(g: AreaGeometry | null) {
    this.geometry = g
    this.drag = null
    this.refresh()
    this.preview(null)
  }

  destroy() {
    this.map.off('moveend', this.refresh)
    this.map.off('mousemove', this.onMove)
    this.map.off('mouseup', this.onUp)
  }

  refresh = () => {
    const src = this.map.getSource('handles') as GeoJSONSource | undefined
    if (!src) return
    if (!this.geometry) {
      this.vertices = []
      this.mids = []
      src.setData({ type: 'FeatureCollection', features: [] })
      return
    }
    const b = this.map.getBounds()
    const h = handlesOf(this.geometry, [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], MAX_HANDLES)
    this.vertices = h.vertices
    this.mids = h.midpoints
    const features: Feature[] = [
      ...h.midpoints.map((m, i): Feature => ({ type: 'Feature', properties: { kind: 'm', i }, geometry: { type: 'Point', coordinates: m.at } })),
      ...h.vertices.map((p, i): Feature => ({ type: 'Feature', properties: { kind: 'v', i }, geometry: { type: 'Point', coordinates: p } })),
    ]
    src.setData({ type: 'FeatureCollection', features: h.truncated ? [] : features })
    this.cb.onInfo({ vertices: h.vertices.length, truncated: h.truncated })
  }

  private preview(g: AreaGeometry | null) {
    const src = this.map.getSource('vertexPreview') as GeoJSONSource | undefined
    src?.setData({ type: 'FeatureCollection', features: g ? [{ type: 'Feature', properties: {}, geometry: g }] : [] })
  }

  private onEnter = () => {
    if (!this.drag) this.map.getCanvas().style.cursor = 'grab'
  }
  private onLeave = () => {
    if (!this.drag) this.map.getCanvas().style.cursor = ''
  }

  private onDownVertex = (e: MapLayerMouseEvent) => {
    if (e.originalEvent.button !== 0) return
    const i = e.features?.[0]?.properties?.i as number | undefined
    if (i === undefined) return
    e.preventDefault()
    if (e.originalEvent.altKey) return this.cb.onAction({ type: 'delete', p: this.vertices[i] })
    this.drag = { kind: 'v', i }
    this.map.getCanvas().style.cursor = 'grabbing'
  }

  private onDownMid = (e: MapLayerMouseEvent) => {
    if (e.originalEvent.button !== 0) return
    const i = e.features?.[0]?.properties?.i as number | undefined
    if (i === undefined) return
    e.preventDefault()
    this.drag = { kind: 'm', i }
    this.map.getCanvas().style.cursor = 'grabbing'
  }

  private onDelete = (e: MapLayerMouseEvent) => {
    const i = e.features?.[0]?.properties?.i as number | undefined
    if (i === undefined) return
    e.preventDefault()
    this.cb.onAction({ type: 'delete', p: this.vertices[i] })
  }

  private onMove = (e: MapMouseEvent) => {
    if (!this.drag || !this.geometry) return
    const to: Position = [e.lngLat.lng, e.lngLat.lat]
    const g =
      this.drag.kind === 'v'
        ? moveVertexIn(this.geometry, this.vertices[this.drag.i], to)
        : insertVertexIn(this.geometry, this.mids[this.drag.i].a, this.mids[this.drag.i].b, to)
    this.preview(g)
  }

  private onUp = (e: MapMouseEvent) => {
    if (!this.drag) return
    const d = this.drag
    this.drag = null
    this.map.getCanvas().style.cursor = ''
    this.preview(null)
    const to: Position = [Math.round(e.lngLat.lng * 1e5) / 1e5, Math.round(e.lngLat.lat * 1e5) / 1e5]
    if (d.kind === 'v') {
      const from = this.vertices[d.i]
      const a = this.map.project(from as [number, number])
      if (Math.hypot(a.x - e.point.x, a.y - e.point.y) < 3) return
      this.cb.onAction({ type: 'move', from, to })
    } else {
      const m = this.mids[d.i]
      this.cb.onAction({ type: 'insert', a: m.a, b: m.b, to })
    }
  }
}
