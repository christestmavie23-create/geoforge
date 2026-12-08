import type { Position } from 'geojson'
import type { AreaGeometry } from '../core/types'
import { GeoOperationError, unionAll, type BBox } from './clip'

const EARTH_RADIUS_KM = 6371.0088
const toRad = Math.PI / 180

export function haversineKm(a: Position, b: Position): number {
  const dLat = (b[1] - a[1]) * toRad
  const dLon = (b[0] - a[0]) * toRad
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * toRad) * Math.cos(b[1] * toRad) * Math.sin(dLon / 2) ** 2
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(s)))
}

export function lineLengthKm(line: Position[]): number {
  let len = 0
  for (let i = 1; i < line.length; i++) len += haversineKm(line[i - 1], line[i])
  return len
}

function cross(o: Position, a: Position, b: Position): number {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
}

/** Intersection stricte de deux segments [a,b] et [c,d]. */
export function segmentsCross(a: Position, b: Position, c: Position, d: Position): boolean {
  const d1 = cross(c, d, a), d2 = cross(c, d, b), d3 = cross(a, b, c), d4 = cross(a, b, d)
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))
}

export function selfIntersects(line: Position[]): boolean {
  for (let i = 1; i < line.length; i++)
    for (let j = i + 2; j < line.length; j++) if (segmentsCross(line[i - 1], line[i], line[j - 1], line[j])) return true
  return false
}

/** Nettoie une polyligne saisie : points consécutifs identiques supprimés. */
export function cleanLine(line: Position[]): Position[] {
  return line.filter((p, i) => i === 0 || p[0] !== line[i - 1][0] || p[1] !== line[i - 1][1])
}

/** Point de sortie du rayon [from → through) prolongé jusqu'au bord de l'emprise. */
function rayToBox(from: Position, through: Position, b: BBox): Position {
  const dx = through[0] - from[0]
  const dy = through[1] - from[1]
  let t = Infinity
  if (dx > 0) t = Math.min(t, (b[2] - through[0]) / dx)
  if (dx < 0) t = Math.min(t, (b[0] - through[0]) / dx)
  if (dy > 0) t = Math.min(t, (b[3] - through[1]) / dy)
  if (dy < 0) t = Math.min(t, (b[1] - through[1]) / dy)
  if (!Number.isFinite(t) || t < 0) t = 0
  return [through[0] + dx * t, through[1] + dy * t]
}

/** Position d'un point du bord de l'emprise, en parcourant le contour dans le sens direct (0 à 4). */
function perimeterPos(p: Position, b: BBox): number {
  const [x0, y0, x1, y1] = b
  const eps = 1e-9
  if (Math.abs(p[1] - y0) < eps) return (p[0] - x0) / (x1 - x0) // bas
  if (Math.abs(p[0] - x1) < eps) return 1 + (p[1] - y0) / (y1 - y0) // droite
  if (Math.abs(p[1] - y1) < eps) return 2 + (x1 - p[0]) / (x1 - x0) // haut
  return 3 + (y1 - p[1]) / (y1 - y0) // gauche
}

const CORNERS = (b: BBox): Position[] => [
  [b[2], b[1]], // s = 1
  [b[2], b[3]], // s = 2
  [b[0], b[3]], // s = 3
  [b[0], b[1]], // s = 4 (≡ 0)
]

/**
 * Transforme une ligne de coupe en polygone « d'un côté de la ligne » : les deux extrémités
 * sont prolongées en ligne droite jusqu'au bord de l'emprise, puis on referme en longeant ce
 * bord. Intersection et différence avec ce polygone donnent les deux morceaux, qui partagent
 * exactement le même tracé de coupe.
 */
export function sidePolygon(rawLine: Position[], area: BBox): AreaGeometry {
  const line = cleanLine(rawLine)
  if (line.length < 2) throw new GeoOperationError('La ligne de coupe doit comporter au moins deux points.')
  const xs = line.map((p) => p[0]), ys = line.map((p) => p[1])
  const minX = Math.min(area[0], ...xs), maxX = Math.max(area[2], ...xs)
  const minY = Math.min(area[1], ...ys), maxY = Math.max(area[3], ...ys)
  const m = Math.max(maxX - minX, maxY - minY) * 0.25 + 0.5
  const b: BBox = [minX - m, Math.max(-89.9, minY - m), maxX + m, Math.min(89.9, maxY + m)]

  const start = rayToBox(line[1], line[0], b)
  const end = rayToBox(line[line.length - 2], line[line.length - 1], b)
  const full = cleanLine([start, ...line, end])
  if (selfIntersects(full)) throw new GeoOperationError('La ligne de coupe ne doit pas se croiser elle-même.')

  const sEnd = perimeterPos(end, b)
  let sStart = perimeterPos(start, b)
  if (sStart <= sEnd) sStart += 4
  const ring: Position[] = [...full]
  const corners = CORNERS(b)
  for (let k = Math.floor(sEnd) + 1; k < sStart; k++) ring.push(corners[(k - 1) % 4])
  ring.push(full[0])
  return { type: 'Polygon', coordinates: [ring] }
}

/**
 * Tampon d'une polyligne (largeur totale en km) : rectangles le long des segments et disques
 * aux sommets, dans une projection équirectangulaire locale, puis union.
 */
export function bufferLine(rawLine: Position[], widthKm: number): AreaGeometry {
  const line = cleanLine(rawLine)
  if (line.length < 2) throw new GeoOperationError('Le tracé doit comporter au moins deux points.')
  if (!(widthKm > 0)) throw new GeoOperationError('La largeur doit être positive.')
  const lat0 = line.reduce((s, p) => s + p[1], 0) / line.length
  const kx = 111.32 * Math.cos(lat0 * toRad)
  const ky = 110.57
  const proj = (p: Position): Position => [p[0] * kx, p[1] * ky]
  const unproj = (p: Position): Position => [p[0] / kx, p[1] / ky]
  const r = widthKm / 2
  const pieces: AreaGeometry[] = []
  const pts = line.map(proj)
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i]
    const len = Math.hypot(bx - ax, by - ay)
    if (!len) continue
    const nx = (-(by - ay) / len) * r, ny = ((bx - ax) / len) * r
    const rect = [[ax + nx, ay + ny], [bx + nx, by + ny], [bx - nx, by - ny], [ax - nx, ay - ny], [ax + nx, ay + ny]]
    pieces.push({ type: 'Polygon', coordinates: [rect.map(unproj)] })
  }
  for (const [cx, cy] of pts) {
    const ring: Position[] = []
    for (let k = 0; k <= 16; k++) {
      const a = (k / 16) * 2 * Math.PI
      ring.push(unproj([cx + r * Math.cos(a), cy + r * Math.sin(a)]))
    }
    ring[16] = ring[0]
    pieces.push({ type: 'Polygon', coordinates: [ring] })
  }
  const g = unionAll(pieces)
  if (!g) throw new GeoOperationError('Le tracé est trop court.')
  return g
}

/** Enveloppe convexe (chaîne monotone d'Andrew). */
export function convexHull(points: Position[]): AreaGeometry {
  const pts = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  if (pts.length < 3) throw new GeoOperationError('Pas assez de points pour une enveloppe.')
  const lower: Position[] = []
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop()
    lower.push(p)
  }
  const upper: Position[] = []
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i]
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop()
    upper.push(p)
  }
  const ring = [...lower.slice(0, -1), ...upper.slice(0, -1)]
  ring.push(ring[0])
  return { type: 'Polygon', coordinates: [ring] }
}
