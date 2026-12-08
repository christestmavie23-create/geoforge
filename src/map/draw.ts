import type { GeoJSONSource, Map as MLMap, MapMouseEvent } from 'maplibre-gl'
import type { Feature, Position } from 'geojson'

export interface DrawSpec {
  type: 'line' | 'polygon'
  /** Aimanter les points sur les sommets des cours d'eau et lacs proches. */
  snap?: 'water'
}

interface Callbacks {
  onComplete(coords: Position[]): void
  onChange(points: number): void
}

const SNAP_PX = 12
const CLOSE_PX = 10

/**
 * Tracé de lignes et de polygones sur la carte, sans dépendance externe.
 *  - clic : ajoute un point ; double-clic, Entrée ou clic sur le premier point : termine ;
 *  - mode main levée : on dessine en maintenant le bouton enfoncé ;
 *  - Retour arrière : retire le dernier point ; Échap : annule (géré par l'application).
 */
export class DrawController {
  private spec: DrawSpec | null = null
  private points: Position[] = []
  private cursor: Position | null = null
  private freehand = false
  private sketching = false

  constructor(
    private map: MLMap,
    private cb: Callbacks,
  ) {
    map.on('click', this.onClick)
    map.on('dblclick', this.onDblClick)
    map.on('mousemove', this.onMove)
    map.on('mousedown', this.onDown)
    map.on('mouseup', this.onUp)
  }

  get active() {
    return !!this.spec
  }

  start(spec: DrawSpec, freehand: boolean) {
    this.spec = spec
    this.points = []
    this.cursor = null
    this.freehand = freehand
    this.map.doubleClickZoom.disable()
    this.map.getCanvas().style.cursor = 'crosshair'
    this.render()
  }

  stop() {
    if (!this.spec) return
    this.spec = null
    this.points = []
    this.sketching = false
    this.map.doubleClickZoom.enable()
    this.map.dragPan.enable()
    this.map.getCanvas().style.cursor = ''
    this.render()
  }

  setFreehand(on: boolean) {
    this.freehand = on
  }

  undo() {
    this.points.pop()
    this.render()
  }

  finish() {
    if (!this.spec) return
    const min = this.spec.type === 'polygon' ? 3 : 2
    if (this.points.length < min) return
    const coords = this.spec.type === 'polygon' ? [...this.points, this.points[0]] : [...this.points]
    this.stop()
    this.cb.onComplete(coords)
  }

  destroy() {
    this.map.off('click', this.onClick)
    this.map.off('dblclick', this.onDblClick)
    this.map.off('mousemove', this.onMove)
    this.map.off('mousedown', this.onDown)
    this.map.off('mouseup', this.onUp)
  }

  private px(p: Position) {
    return this.map.project(p as [number, number])
  }

  private snap(e: MapMouseEvent): Position {
    const p: Position = [e.lngLat.lng, e.lngLat.lat]
    if (this.spec?.snap !== 'water') return p
    const { x, y } = e.point
    const feats = this.map.queryRenderedFeatures(
      [
        [x - SNAP_PX, y - SNAP_PX],
        [x + SNAP_PX, y + SNAP_PX],
      ],
      { layers: ['river-line', 'canal-line', 'lake-fill'] },
    )
    let best: Position = p
    let bestD = SNAP_PX
    for (const f of feats) {
      const g = f.geometry
      const coords: Position[] =
        g.type === 'LineString' ? g.coordinates : g.type === 'MultiLineString' ? g.coordinates.flat() : g.type === 'Polygon' ? g.coordinates.flat() : g.type === 'MultiPolygon' ? g.coordinates.flat(2) : []
      for (const c of coords) {
        const q = this.px(c)
        const d = Math.hypot(q.x - x, q.y - y)
        if (d < bestD) {
          bestD = d
          best = c
        }
      }
    }
    return best
  }

  private onClick = (e: MapMouseEvent) => {
    if (!this.spec || this.freehand) return
    const p = this.snap(e)
    if (this.spec.type === 'polygon' && this.points.length >= 3) {
      const first = this.px(this.points[0])
      if (Math.hypot(first.x - e.point.x, first.y - e.point.y) < CLOSE_PX) return this.finish()
    }
    this.points.push(p)
    this.render()
  }

  private onDblClick = (e: MapMouseEvent) => {
    if (!this.spec || this.freehand) return
    e.preventDefault()
    // Le double-clic a ajouté deux points quasi identiques : on n'en garde qu'un.
    const n = this.points.length
    if (n >= 2) {
      const a = this.px(this.points[n - 1]), b = this.px(this.points[n - 2])
      if (Math.hypot(a.x - b.x, a.y - b.y) < 4) this.points.pop()
    }
    this.finish()
  }

  private onMove = (e: MapMouseEvent) => {
    if (!this.spec) return
    const p: Position = [e.lngLat.lng, e.lngLat.lat]
    if (this.sketching) {
      const last = this.points[this.points.length - 1]
      const a = this.px(last)
      if (Math.hypot(a.x - e.point.x, a.y - e.point.y) > 4) this.points.push(p)
    }
    this.cursor = p
    this.render()
  }

  private onDown = (e: MapMouseEvent) => {
    if (!this.spec || !this.freehand || e.originalEvent.button !== 0) return
    e.preventDefault()
    this.map.dragPan.disable()
    this.sketching = true
    this.points = [this.snap(e)]
  }

  private onUp = () => {
    if (!this.sketching) return
    this.sketching = false
    this.map.dragPan.enable()
    this.finish()
  }

  private render() {
    const src = this.map.getSource('draw') as GeoJSONSource | undefined
    if (!src) return
    const features: Feature[] = []
    const pts = this.points
    if (this.spec) {
      const withCursor = this.cursor && !this.sketching ? [...pts, this.cursor] : pts
      if (this.spec.type === 'polygon' && withCursor.length >= 3)
        features.push({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[...withCursor, withCursor[0]]] } })
      if (pts.length >= 2) features.push({ type: 'Feature', properties: { rubber: false }, geometry: { type: 'LineString', coordinates: pts } })
      if (pts.length >= 1 && this.cursor && !this.sketching) {
        const tail = [pts[pts.length - 1], this.cursor]
        if (this.spec.type === 'polygon' && pts.length >= 2) tail.push(pts[0])
        features.push({ type: 'Feature', properties: { rubber: true }, geometry: { type: 'LineString', coordinates: tail } })
      }
      if (!this.sketching)
        pts.forEach((p, i) => features.push({ type: 'Feature', properties: { first: i === 0 }, geometry: { type: 'Point', coordinates: p } }))
    }
    src.setData({ type: 'FeatureCollection', features })
    this.cb.onChange(pts.length)
  }
}
