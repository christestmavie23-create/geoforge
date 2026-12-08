import * as polyclip from 'polyclip-ts'
import type { Position } from 'geojson'
import type { AreaGeometry } from '../core/types'
import { areaKm2, polygonsOf } from './measure'

/**
 * Opérations booléennes sur les surfaces (polyclip-ts, algorithme de Martinez–Rueda–Feito,
 * robuste aux auto-intersections). Toutes les fonctions renvoient `null` pour un résultat vide.
 */
export class GeoOperationError extends Error {}

type MultiPoly = polyclip.Geom

/** En dessous de cette superficie (km²), un morceau isolé produit par un calcul est un artefact. */
export const CRUMB_KM2 = 0.01

function toMulti(g: AreaGeometry): MultiPoly {
  return polygonsOf(g) as unknown as MultiPoly
}

function fromMulti(mp: Position[][][], dropCrumbs = true): AreaGeometry | null {
  let polys = mp.filter((p) => p.length && p[0].length >= 4)
  if (dropCrumbs) polys = polys.filter((p) => areaKm2({ type: 'Polygon', coordinates: [p[0]] }) >= CRUMB_KM2)
  if (!polys.length) return null
  return polys.length === 1 ? { type: 'Polygon', coordinates: polys[0] } : { type: 'MultiPolygon', coordinates: polys }
}

function guard<T>(label: string, fn: () => T): T {
  try {
    return fn()
  } catch (e) {
    throw new GeoOperationError(`${label} : le calcul géométrique a échoué (${e instanceof Error ? e.message : String(e)}).`)
  }
}

export function unionAll(geoms: AreaGeometry[]): AreaGeometry | null {
  if (!geoms.length) return null
  const [first, ...rest] = geoms.map(toMulti)
  return fromMulti(guard('Union', () => polyclip.union(first, ...rest)) as Position[][][])
}

export function intersect(a: AreaGeometry, b: AreaGeometry): AreaGeometry | null {
  return fromMulti(guard('Intersection', () => polyclip.intersection(toMulti(a), toMulti(b))) as Position[][][])
}

export function subtract(a: AreaGeometry, ...b: AreaGeometry[]): AreaGeometry | null {
  if (!b.length) return a
  return fromMulti(guard('Différence', () => polyclip.difference(toMulti(a), ...b.map(toMulti))) as Position[][][])
}

/** Normalise une géométrie (supprime auto-intersections et anneaux dégénérés). */
export function normalize(g: AreaGeometry): AreaGeometry | null {
  return fromMulti(guard('Nettoyage', () => polyclip.union(toMulti(g))) as Position[][][], false)
}

export type BBox = [number, number, number, number]

/** Emprise simple (sans gestion de l'antiméridien) : sert au pré-filtrage. */
export function rawBBox(g: AreaGeometry): BBox {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const poly of polygonsOf(g))
    for (const [x, y] of poly[0]) {
      if (x < minX) minX = x
      if (y < minY) minY = y
      if (x > maxX) maxX = x
      if (y > maxY) maxY = y
    }
  return [minX, minY, maxX, maxY]
}

const bboxCache = new WeakMap<object, BBox>()
export function cachedBBox(g: AreaGeometry): BBox {
  let b = bboxCache.get(g)
  if (!b) bboxCache.set(g, (b = rawBBox(g)))
  return b
}

export function bboxOverlap(a: BBox, b: BBox): boolean {
  return !(a[2] < b[0] || b[2] < a[0] || a[3] < b[1] || b[3] < a[1])
}

/** Polygone (anneau extérieur fermé) → géométrie, avec contrôles. */
export function ringToPolygon(ring: Position[]): AreaGeometry {
  const pts = ring.filter((p, i) => i === 0 || p[0] !== ring[i - 1][0] || p[1] !== ring[i - 1][1])
  const closed = pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1] ? pts : [...pts, pts[0]]
  if (closed.length < 4) throw new GeoOperationError('Une zone doit comporter au moins trois points.')
  const g = normalize({ type: 'Polygon', coordinates: [closed] })
  if (!g || areaKm2(g) < CRUMB_KM2) throw new GeoOperationError('La zone dessinée est vide ou trop petite.')
  return g
}
