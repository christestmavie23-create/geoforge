import type { Position } from 'geojson'
import type { AreaGeometry } from '../core/types'
import { polygonsOf } from './measure'

/**
 * Édition de sommets. Les territoires voisins partagent exactement les mêmes sommets le long
 * de leurs frontières (données préparées en topologie) : modifier un sommet partout où il
 * apparaît déplace donc la frontière commune sans créer de trou ni de chevauchement.
 */

export const samePoint = (a: Position, b: Position) => a[0] === b[0] && a[1] === b[1]

export function hasVertex(g: AreaGeometry, p: Position): boolean {
  for (const poly of polygonsOf(g)) for (const ring of poly) for (const q of ring) if (samePoint(q, p)) return true
  return false
}

function mapRings(g: AreaGeometry, fn: (ring: Position[]) => Position[] | null): AreaGeometry | null {
  let changed = false
  const polys: Position[][][] = []
  for (const poly of polygonsOf(g)) {
    const rings: Position[][] = []
    for (let i = 0; i < poly.length; i++) {
      const out = fn(poly[i])
      if (out !== poly[i]) changed = true
      if (out && out.length >= 4) rings.push(out)
      else if (i === 0) {
        rings.length = 0
        break
      }
    }
    if (rings.length) polys.push(rings)
  }
  if (!changed) return g
  if (!polys.length) return null
  return polys.length === 1 ? { type: 'Polygon', coordinates: polys[0] } : { type: 'MultiPolygon', coordinates: polys }
}

/** Remplace toutes les occurrences du sommet `from` par `to`. Renvoie la géométrie d'origine si absent. */
export function moveVertexIn(g: AreaGeometry, from: Position, to: Position): AreaGeometry | null {
  return mapRings(g, (ring) => {
    if (!ring.some((p) => samePoint(p, from))) return ring
    return ring.map((p) => (samePoint(p, from) ? [to[0], to[1]] : p))
  })
}

/** Insère `at` entre les sommets consécutifs a et b (dans un sens ou dans l'autre). */
export function insertVertexIn(g: AreaGeometry, a: Position, b: Position, at: Position): AreaGeometry | null {
  return mapRings(g, (ring) => {
    let out: Position[] | null = null
    for (let i = 1; i < ring.length; i++) {
      const p = ring[i - 1], q = ring[i]
      if ((samePoint(p, a) && samePoint(q, b)) || (samePoint(p, b) && samePoint(q, a))) {
        out ??= ring.slice(0, i)
        out.push([at[0], at[1]])
      }
      if (out) out.push(q)
    }
    if (!out) return ring
    return out
  })
}

/** Supprime le sommet `p` (un anneau réduit à moins de 3 sommets disparaît). */
export function deleteVertexIn(g: AreaGeometry, p: Position): AreaGeometry | null {
  return mapRings(g, (ring) => {
    if (!ring.some((q) => samePoint(q, p))) return ring
    const inner = ring.slice(0, -1).filter((q) => !samePoint(q, p))
    if (inner.length < 3) return null
    return [...inner, inner[0]]
  })
}

/** Liste des sommets et milieux d'arêtes, pour les poignées d'édition (limitée à une emprise). */
export function handlesOf(
  g: AreaGeometry,
  view?: [number, number, number, number],
  max = 4000,
): { vertices: Position[]; midpoints: { a: Position; b: Position; at: Position }[]; truncated: boolean } {
  const inView = (p: Position) => !view || (p[0] >= view[0] && p[0] <= view[2] && p[1] >= view[1] && p[1] <= view[3])
  const vertices: Position[] = []
  const midpoints: { a: Position; b: Position; at: Position }[] = []
  let truncated = false
  for (const poly of polygonsOf(g))
    for (const ring of poly)
      for (let i = 0; i < ring.length - 1; i++) {
        const p = ring[i], q = ring[i + 1]
        if (inView(p)) {
          if (vertices.length >= max) {
            truncated = true
            continue
          }
          vertices.push(p)
        }
        if (inView(p) || inView(q)) midpoints.push({ a: p, b: q, at: [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2] })
      }
  return { vertices, midpoints: truncated ? [] : midpoints, truncated }
}

/** Point dans une surface (règle pair-impair, trous compris). */
export function pointInGeometry(pt: Position, g: AreaGeometry): boolean {
  let inside = false
  for (const poly of polygonsOf(g)) {
    let inPoly = false
    for (const ring of poly) {
      let c = false
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i], [xj, yj] = ring[j]
        if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) c = !c
      }
      if (c) inPoly = !inPoly
    }
    if (inPoly) inside = true
  }
  return inside
}

/** Points d'une ligne ou multi-ligne. */
export function lineVertices(coords: Position[] | Position[][]): Position[] {
  return Array.isArray(coords[0]?.[0]) ? (coords as Position[][]).flat() : (coords as Position[])
}
