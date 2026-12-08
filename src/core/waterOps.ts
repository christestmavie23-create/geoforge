import type { Position } from 'geojson'
import type { AreaGeometry, CustomWater, EditState, LinearGeometry, Water, WaterKind } from './types'
import { cleanName, newId } from './edits'
import { GeoOperationError, normalize, subtract, unionAll } from '../geo/clip'
import { convexHull, cleanLine, lineLengthKm } from '../geo/lines'
import { areaKm2, polygonsOf } from '../geo/measure'

/** Opérations sur l'hydrographie : lacs (surfaces), cours d'eau et canaux (lignes). */

function put(edits: EditState, w: CustomWater): EditState {
  const l = edits.water
  const exists = !!l.custom[w.id]
  return { ...edits, water: { ...l, custom: { ...l.custom, [w.id]: w }, order: exists ? l.order : [...l.order, w.id] } }
}

/** Remplace une entité d'eau (une entité d'origine est masquée et remplacée par une copie modifiée). */
export function replaceWater(edits: EditState, w: Water, geometry: CustomWater['geometry'] | null, origin: CustomWater['origin'] = 'reshape'): { edits: EditState; id: string | null } {
  const l = edits.water
  if (w.source === 'base') {
    const hidden = { ...l.hidden, [w.id]: true as const }
    const next = { ...edits, water: { ...l, hidden } }
    if (!geometry) return { edits: next, id: null }
    const c: CustomWater = { id: newId('w'), name: w.name, kind: w.kind, geometry, origin, createdAt: new Date().toISOString(), from: w.id }
    return { edits: put(next, c), id: c.id }
  }
  if (!geometry) {
    const custom = { ...l.custom }
    delete custom[w.id]
    return { edits: { ...edits, water: { ...l, custom, order: l.order.filter((x) => x !== w.id) } }, id: null }
  }
  return { edits: put(edits, { ...l.custom[w.id], geometry }), id: w.id }
}

export function renameWater(edits: EditState, w: Water, name: string): EditState {
  const n = cleanName(name)
  const l = edits.water
  if (w.source === 'custom') return put(edits, { ...l.custom[w.id], name: n })
  return { ...edits, water: { ...l, overrides: { ...l.overrides, [w.id]: { name: n } } } }
}

export function deleteWater(edits: EditState, w: Water): EditState {
  return replaceWater(edits, w, null).edits
}

export function createLake(edits: EditState, zone: AreaGeometry, name = 'Nouveau lac'): { edits: EditState; id: string } {
  const c: CustomWater = { id: newId('w'), name: cleanName(name), kind: 'lake', geometry: zone, origin: 'draw', createdAt: new Date().toISOString() }
  return { edits: put(edits, c), id: c.id }
}

export function createLine(edits: EditState, rawLine: Position[], kind: Exclude<WaterKind, 'lake'>, name?: string): { edits: EditState; id: string; lengthKm: number } {
  const line = cleanLine(rawLine)
  if (line.length < 2) throw new GeoOperationError('Tracez au moins deux points.')
  const geometry: LinearGeometry = { type: 'LineString', coordinates: line }
  const c: CustomWater = {
    id: newId('w'),
    name: cleanName(name ?? (kind === 'canal' ? 'Nouveau canal' : 'Nouveau cours d’eau')),
    kind,
    geometry,
    origin: 'draw',
    createdAt: new Date().toISOString(),
  }
  return { edits: put(edits, c), id: c.id, lengthKm: lineLengthKm(line) }
}

/** Agrandit (add) ou réduit (remove) un lac avec une zone dessinée. */
export function reshapeLake(edits: EditState, lake: Water, zone: AreaGeometry, mode: 'add' | 'remove'): { edits: EditState; id: string | null; geometry: AreaGeometry | null } {
  if (lake.kind !== 'lake') throw new GeoOperationError('Sélectionnez un lac.')
  const g = lake.geometry as AreaGeometry
  const geometry = mode === 'add' ? unionAll([g, zone]) : subtract(g, zone)
  if (mode === 'remove' && geometry && Math.abs(areaKm2(geometry) - areaKm2(g)) < 0.01)
    throw new GeoOperationError('La zone ne recouvre pas ce lac.')
  const r = replaceWater(edits, lake, geometry)
  return { ...r, geometry }
}

/**
 * Fusionne des lacs. Avec `bridge`, l'espace qui les sépare est inondé (enveloppe convexe) :
 * c'est ainsi qu'on réunit par exemple les Grands Lacs en une mer intérieure.
 */
export function mergeLakes(edits: EditState, lakes: Water[], name: string, bridge: boolean): { edits: EditState; id: string; geometry: AreaGeometry } {
  if (lakes.length < 2 || lakes.some((l) => l.kind !== 'lake')) throw new GeoOperationError('Sélectionnez au moins deux lacs.')
  const geoms = lakes.map((l) => l.geometry as AreaGeometry)
  const geometry = bridge
    ? normalize(convexHull(geoms.flatMap((g) => polygonsOf(g).map((p) => p[0])).flat()))
    : unionAll(geoms)
  if (!geometry) throw new GeoOperationError('La fusion n’a produit aucune géométrie.')
  let next = edits
  for (const l of lakes) next = replaceWater(next, l, null).edits
  const c: CustomWater = { id: newId('w'), name: cleanName(name), kind: 'lake', geometry, origin: 'merge', createdAt: new Date().toISOString() }
  return { edits: put(next, c), id: c.id, geometry }
}

export function waterMeasure(w: Water): { label: string; value: number } {
  if (w.kind === 'lake') return { label: 'Superficie', value: areaKm2(w.geometry as AreaGeometry) }
  const g = w.geometry as LinearGeometry
  const lines = g.type === 'LineString' ? [g.coordinates] : g.coordinates
  return { label: 'Longueur', value: lines.reduce((s, l) => s + lineLengthKm(l), 0) }
}
