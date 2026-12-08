import type { Position } from 'geojson'
import type { AreaGeometry, CustomUnit, EditState, Unit } from './types'
import { addShares, applyChanges, newId, safeArea, scaleShares, type GeometryChange } from './edits'
import type { Plan, ZoneContext } from './reshape'
import { bboxOverlap, cachedBBox, GeoOperationError, intersect, normalize, subtract, unionAll, type BBox } from '../geo/clip'
import { areaKm2, polygonsOf } from '../geo/measure'
import { segmentsCross } from '../geo/lines'
import { deleteVertexIn, insertVertexIn, moveVertexIn, samePoint } from '../geo/vertices'

export type VertexAction =
  | { type: 'move'; from: Position; to: Position }
  /** Insère un sommet sur l'arête [a, b] puis le place en `to`. */
  | { type: 'insert'; a: Position; b: Position; to: Position }
  | { type: 'delete'; p: Position }

function anchor(a: VertexAction): Position {
  return a.type === 'move' ? a.from : a.type === 'insert' ? a.a : a.p
}

function apply(g: AreaGeometry, a: VertexAction): AreaGeometry | null {
  if (a.type === 'move') return moveVertexIn(g, a.from, a.to)
  if (a.type === 'insert') return insertVertexIn(g, a.a, a.b, a.to)
  return deleteVertexIn(g, a.p)
}

function containsPoint(g: AreaGeometry, p: Position): boolean {
  const b = cachedBBox(g)
  return p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3]
}

/** Points concernés : le sommet, sa nouvelle position et ses voisins immédiats dans les anneaux. */
function localPoints(g: AreaGeometry, action: VertexAction): Position[] {
  const pts: Position[] = action.type === 'move' ? [action.from, action.to] : action.type === 'insert' ? [action.a, action.b, action.to] : [action.p]
  const p = anchor(action)
  for (const poly of polygonsOf(g))
    for (const ring of poly)
      for (let i = 0; i < ring.length - 1; i++)
        if (samePoint(ring[i], p)) pts.push(ring[i === 0 ? ring.length - 2 : i - 1], ring[i + 1])
  return pts
}

/** Le contour modifié se recoupe-t-il près du sommet ? (sinon, inutile de renormaliser) */
function crossesNear(g: AreaGeometry, near: BBox): boolean {
  const segs: [Position, Position][] = []
  for (const poly of polygonsOf(g))
    for (const ring of poly)
      for (let i = 1; i < ring.length; i++) {
        const a = ring[i - 1], b = ring[i]
        if (Math.max(a[0], b[0]) < near[0] || Math.min(a[0], b[0]) > near[2] || Math.max(a[1], b[1]) < near[1] || Math.min(a[1], b[1]) > near[3]) continue
        segs.push([a, b])
      }
  for (let i = 0; i < segs.length; i++)
    for (let j = i + 1; j < segs.length; j++) if (segmentsCross(segs[i][0], segs[i][1], segs[j][0], segs[j][1])) return true
  return false
}

/**
 * Applique l'action à une liste d'entités puis résout les chevauchements. Tous les calculs
 * sont limités au voisinage du sommet : le reste des contours est inchangé par construction.
 */
function editLayer<T extends { id: string; geometry: AreaGeometry }>(items: T[], action: VertexAction) {
  const p = anchor(action)
  const changed = new Map<string, { item: T; geometry: AreaGeometry | null }>()
  const pts: Position[] = []
  for (const it of items) {
    if (!containsPoint(it.geometry, p)) continue
    const next = apply(it.geometry, action)
    if (next === it.geometry) continue
    pts.push(...localPoints(it.geometry, action))
    changed.set(it.id, { item: it, geometry: next })
  }
  const reduced = new Map<string, { item: T; geometry: AreaGeometry | null; lostKm2: number }>()
  if (!changed.size) return { changed, reduced }

  const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1])
  const m = 1e-6
  const near: BBox = [Math.min(...xs) - m, Math.min(...ys) - m, Math.max(...xs) + m, Math.max(...ys) + m]
  for (const c of changed.values()) if (c.geometry && crossesNear(c.geometry, near)) c.geometry = normalize(c.geometry)

  const grown = [...changed.values()].filter((c) => c.geometry)
  if (grown.length) {
    const box: AreaGeometry = {
      type: 'Polygon',
      coordinates: [[[near[0], near[1]], [near[2], near[1]], [near[2], near[3]], [near[0], near[3]], [near[0], near[1]]]],
    }
    const local = unionAll(grown.map((c) => intersect(c.geometry!, box)).filter((g): g is AreaGeometry => !!g))
    if (local) {
      for (const it of items) {
        if (changed.has(it.id) || !bboxOverlap(cachedBBox(it.geometry), near)) continue
        const inter = intersect(it.geometry, local)
        if (!inter || areaKm2(inter) < 0.01) continue
        reduced.set(it.id, { item: it, geometry: subtract(it.geometry, local), lostKm2: areaKm2(inter) })
      }
    }
  }
  return { changed, reduced }
}

/**
 * Modifie un sommet partout où il apparaît : territoires ET subdivisions (qui partagent les
 * mêmes sommets le long des frontières). Si un contour déplacé empiète sur un voisin qui ne
 * partageait pas ce sommet, le voisin cède la surface correspondante.
 */
export function planVertexEdit(ctx: ZoneContext, action: VertexAction): Plan {
  if (action.type === 'move' && action.from[0] === action.to[0] && action.from[1] === action.to[1])
    throw new GeoOperationError('Le sommet n’a pas bougé.')
  const terr = editLayer(ctx.world, action)
  const unitsRes = editLayer(ctx.units, action)
  if (!terr.changed.size && !unitsRes.changed.size) throw new GeoOperationError('Aucun contour ne passe par ce sommet.')

  // Parts de superficie : ce que perdent les uns est attribué à ceux qui grandissent.
  const changes: GeometryChange[] = []
  const losses: { shares: Record<string, number> }[] = []
  const growers: { idx: number; growth: number }[] = []
  for (const { item, geometry } of terr.changed.values()) {
    const before = safeArea(item.geometry)
    const after = geometry ? areaKm2(geometry) : 0
    changes.push({ t: item, geometry, keep: Math.min(1, after / before) })
    if (after > before) growers.push({ idx: changes.length - 1, growth: after - before })
    else if (after < before) losses.push({ shares: scaleShares(item.shares, (before - after) / before) })
  }
  for (const { item, geometry, lostKm2 } of terr.reduced.values()) {
    const before = safeArea(item.geometry)
    changes.push({ t: item, geometry, keep: geometry ? Math.max(0, 1 - lostKm2 / before) : 0 })
    losses.push({ shares: scaleShares(item.shares, Math.min(1, lostKm2 / before)) })
  }
  const totalGrowth = growers.reduce((s, g) => s + g.growth, 0)
  if (totalGrowth > 0)
    for (const g of growers) changes[g.idx].gains = addShares(...losses.map((l) => scaleShares(l.shares, g.growth / totalGrowth)))

  const r = applyChanges(ctx.edits, changes)
  const edits = applyUnitGeometries(r.edits, [
    ...[...unitsRes.changed.values()].map((c) => ({ unit: c.item, geometry: c.geometry })),
    ...[...unitsRes.reduced.values()].map((c) => ({ unit: c.item, geometry: c.geometry })),
  ])

  return {
    edits,
    preview: [...terr.changed.values()].map((c) => c.geometry).filter((g): g is AreaGeometry => !!g),
    areaKm2: 0,
    affected: [...terr.changed.values(), ...terr.reduced.values()].map((c) => ({
      id: c.item.id,
      name: c.item.name,
      color: c.item.color,
      takenKm2: 0,
      removed: !c.geometry,
    })),
    warnings: [],
  }
}

/** Remplace la géométrie de subdivisions (une unité d'origine devient une unité dérivée). */
export function applyUnitGeometries(edits: EditState, items: { unit: Unit; geometry: AreaGeometry | null }[]): EditState {
  if (!items.length) return edits
  const l = edits.units
  const hidden = { ...l.hidden }
  const custom = { ...l.custom }
  let order = [...l.order]
  for (const { unit: u, geometry } of items) {
    if (u.source === 'base') {
      hidden[u.id] = true
      if (geometry) {
        const id = newId('u')
        const c: CustomUnit = { id, name: u.name, geometry, country: u.country, origin: 'reshape', type: u.base?.type, members: [], baseIds: [u.id] }
        custom[id] = c
        order.push(id)
      }
    } else if (geometry) custom[u.id] = { ...custom[u.id], geometry, members: [] }
    else {
      delete custom[u.id]
      order = order.filter((x) => x !== u.id)
    }
  }
  return { ...edits, units: { ...l, hidden, custom, order } }
}

/** Sommet d'un lac (les lacs ne partagent pas leurs sommets avec les terres). */
export function editLakeVertex(geometry: AreaGeometry, action: VertexAction): AreaGeometry {
  const next = apply(geometry, action)
  const clean = next ? normalize(next) : null
  if (!clean) throw new GeoOperationError('Le lac ne peut pas avoir moins de trois sommets.')
  return clean
}
