import turfArea from '@turf/area'
import polylabel from 'polylabel'
import type { Position } from 'geojson'
import type { AreaGeometry } from '../core/types'

const EARTH_RADIUS_KM = 6371.0088

/** Liste des polygones (anneaux) d'une géométrie surfacique. */
export function polygonsOf(g: AreaGeometry): Position[][][] {
  return g.type === 'Polygon' ? [g.coordinates] : g.coordinates
}

const areaCache = new WeakMap<object, number>()

/** Superficie géodésique en km² (mise en cache par géométrie). */
export function areaKm2(g: AreaGeometry): number {
  const cached = areaCache.get(g)
  if (cached !== undefined) return cached
  const a = turfArea(g) / 1e6
  areaCache.set(g, a)
  return a
}

function haversineKm(a: Position, b: Position): number {
  const toRad = Math.PI / 180
  const dLat = (b[1] - a[1]) * toRad
  const dLon = (b[0] - a[0]) * toRad
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * toRad) * Math.cos(b[1] * toRad) * Math.sin(dLon / 2) ** 2
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(s)))
}

function ringLengthKm(ring: Position[]): number {
  let len = 0
  for (let i = 1; i < ring.length; i++) len += haversineKm(ring[i - 1], ring[i])
  return len
}

/** Longueur totale du contour (tous anneaux confondus), en km. */
export function perimeterKm(g: AreaGeometry): number {
  let total = 0
  for (const poly of polygonsOf(g)) for (const ring of poly) total += ringLengthKm(ring)
  return total
}

export function partCount(g: AreaGeometry): number {
  return g.type === 'Polygon' ? 1 : g.coordinates.length
}

export function holeCount(g: AreaGeometry): number {
  return polygonsOf(g).reduce((n, p) => n + p.length - 1, 0)
}

/** Aire plane approximative d'un anneau (en degrés², signe ignoré) : sert uniquement à comparer. */
function planarRingArea(ring: Position[]): number {
  let s = 0
  for (let i = 1; i < ring.length; i++) s += ring[i - 1][0] * ring[i][1] - ring[i][0] * ring[i - 1][1]
  return Math.abs(s / 2)
}

const labelCache = new WeakMap<object, [number, number]>()

/**
 * Point d'ancrage de l'étiquette : « pôle d'inaccessibilité » du plus grand polygone,
 * c'est-à-dire le point intérieur le plus éloigné des bords (plus lisible qu'un centroïde,
 * qui peut tomber hors du territoire).
 */
export function labelPoint(g: AreaGeometry): [number, number] {
  const cached = labelCache.get(g)
  if (cached) return cached
  let best = polygonsOf(g)[0]
  let bestArea = -1
  for (const poly of polygonsOf(g)) {
    const a = planarRingArea(poly[0]) * Math.cos(((poly[0][0][1] ?? 0) * Math.PI) / 180)
    if (a > bestArea) {
      bestArea = a
      best = poly
    }
  }
  const precision = Math.max(0.01, Math.sqrt(bestArea) / 50)
  const p = polylabel(best as [number, number][][], precision)
  const result: [number, number] = [p[0], p[1]]
  labelCache.set(g, result)
  return result
}

/**
 * Emprise [ouest, sud, est, nord]. Pour un territoire à cheval sur l'antiméridien
 * (Russie, Fidji…), l'emprise la plus étroite est retenue : `est` peut alors dépasser 180.
 */
export function bboxOf(g: AreaGeometry): [number, number, number, number] {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  let minXs = Infinity, maxXs = -Infinity // longitudes décalées dans [0, 360[
  for (const poly of polygonsOf(g))
    for (const [x, y] of poly[0]) {
      const xs = x < 0 ? x + 360 : x
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (xs < minXs) minXs = xs
      if (xs > maxXs) maxXs = xs
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
  if (maxXs - minXs < maxX - minX - 1e-9) return [minXs, minY, maxXs, maxY]
  return [minX, minY, maxX, maxY]
}
