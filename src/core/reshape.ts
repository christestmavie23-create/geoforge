import type { Position } from 'geojson'
import type { AreaGeometry, CustomWater, EditState, LinearGeometry, Territory, Unit, Water } from './types'
import { addShares, addTerritory, applyChanges, contrastingColor, newId, safeArea, scaleShares, type GeometryChange } from './edits'
import { bboxOverlap, cachedBBox, GeoOperationError, intersect, rawBBox, subtract, unionAll, type BBox } from '../geo/clip'
import { areaKm2, labelPoint, partCount, polygonsOf } from '../geo/measure'
import { bufferLine, cleanLine, segmentsCross, sidePolygon } from '../geo/lines'
import { pointInGeometry } from '../geo/vertices'

/**
 * Remodelage des terres : zones dessinées, coupes, détroits.
 * Chaque opération est « planifiée » : le plan contient l'état résultant (pour l'aperçu et la
 * validation) et un rapport lisible. Valider un plan = l'appliquer à l'historique.
 */

export type ZoneMode = 'new-territory' | 'new-land' | 'annex' | 'submerge'

export interface Affected {
  id: string
  name: string
  color: string
  takenKm2: number
  removed: boolean
}

export interface Plan {
  edits: EditState
  /** Géométries à montrer en aperçu (résultat principal). */
  preview: AreaGeometry[]
  /** Identifiant du territoire créé (à nommer dans le dialogue), le cas échéant. */
  createdId?: string
  /** Identifiant final du territoire cible (annexion, coupe…). */
  targetId?: string
  areaKm2: number
  affected: Affected[]
  warnings: string[]
}

const MIN_KM2 = 0.05

/* --- Propagation aux couches secondaires ----------------------------------- */

/** Retire une zone des subdivisions (submersion, terre nouvelle prise sur des subdivisions). */
export function cutUnits(edits: EditState, units: Unit[], zone: AreaGeometry): EditState {
  const zb = rawBBox(zone)
  const l = edits.units
  const hidden = { ...l.hidden }
  const custom = { ...l.custom }
  let order = [...l.order]
  let changed = false
  for (const u of units) {
    if (!bboxOverlap(cachedBBox(u.geometry), zb)) continue
    const inter = intersect(u.geometry, zone)
    if (!inter || areaKm2(inter) < MIN_KM2) continue
    changed = true
    const rest = subtract(u.geometry, zone)
    if (u.source === 'base') {
      hidden[u.id] = true
      if (rest) {
        const id = newId('u')
        custom[id] = { id, name: u.name, geometry: rest, country: u.country, origin: 'reshape', type: u.base?.type, members: [], baseIds: [u.id] }
        order.push(id)
      }
    } else if (rest) {
      custom[u.id] = { ...custom[u.id], geometry: rest, members: [] }
    } else {
      delete custom[u.id]
      order = order.filter((x) => x !== u.id)
    }
  }
  return changed ? { ...edits, units: { ...l, hidden, custom, order } } : edits
}

/** Garde les portions d'une ligne situées hors d'une zone (approximation par sommets). */
function clipLineOutside(g: LinearGeometry, zone: AreaGeometry): LinearGeometry | null {
  const lines = g.type === 'LineString' ? [g.coordinates] : g.coordinates
  const out: Position[][] = []
  let removed = false
  for (const line of lines) {
    let cur: Position[] = []
    for (const p of line) {
      if (pointInGeometry(p, zone)) {
        removed = true
        if (cur.length >= 2) out.push(cur)
        cur = []
      } else cur.push(p)
    }
    if (cur.length >= 2) out.push(cur)
  }
  if (!removed) return g
  if (!out.length) return null
  return out.length === 1 ? { type: 'LineString', coordinates: out[0] } : { type: 'MultiLineString', coordinates: out }
}

/** Submersion : lacs et cours d'eau situés dans la zone disparaissent (ou sont rognés). */
export function cutWater(edits: EditState, water: Water[], zone: AreaGeometry): EditState {
  const zb = rawBBox(zone)
  const l = edits.water
  const hidden = { ...l.hidden }
  const custom = { ...l.custom }
  let order = [...l.order]
  let changed = false
  for (const w of water) {
    const wb = w.kind === 'lake' ? cachedBBox(w.geometry as AreaGeometry) : lineBBox(w.geometry as LinearGeometry)
    if (!bboxOverlap(wb, zb)) continue
    let next: CustomWater['geometry'] | null
    if (w.kind === 'lake') {
      const inter = intersect(w.geometry as AreaGeometry, zone)
      if (!inter) continue
      next = subtract(w.geometry as AreaGeometry, zone)
    } else {
      next = clipLineOutside(w.geometry as LinearGeometry, zone)
      if (next === w.geometry) continue
    }
    changed = true
    if (w.source === 'base') {
      hidden[w.id] = true
      if (next) {
        const id = newId('w')
        custom[id] = { id, name: w.name, kind: w.kind, geometry: next, origin: 'reshape', createdAt: new Date().toISOString(), from: w.id }
        order.push(id)
      }
    } else if (next) custom[w.id] = { ...custom[w.id], geometry: next }
    else {
      delete custom[w.id]
      order = order.filter((x) => x !== w.id)
    }
  }
  return changed ? { ...edits, water: { ...l, hidden, custom, order } } : edits
}

export function lineBBox(g: LinearGeometry): BBox {
  const pts = g.type === 'LineString' ? g.coordinates : g.coordinates.flat()
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const [x, y] of pts) {
    if (x < minX) minX = x
    if (y < minY) minY = y
    if (x > maxX) maxX = x
    if (y > maxY) maxY = y
  }
  return [minX, minY, maxX, maxY]
}

/* --- Zone dessinée --------------------------------------------------------- */

export interface ZoneContext {
  edits: EditState
  world: Territory[]
  units: Unit[]
  water: Water[]
}

export interface ZoneOptions {
  mode: ZoneMode
  /** Territoire qui reçoit la zone (mode annexion). */
  target?: Territory
  /** Annexion : la partie maritime de la zone devient aussi des terres. */
  includeSea?: boolean
  name?: string
  color?: string
  origin?: 'zone' | 'unit'
}

/**
 * Applique une zone dessinée aux territoires :
 *  - new-territory : les terres comprises dans la zone forment un nouveau territoire ;
 *  - new-land      : toute la zone devient un territoire (île, polder, terres gagnées sur la mer) ;
 *  - annex         : les terres de la zone (et la mer si demandé) rejoignent le territoire cible ;
 *  - submerge      : les terres de la zone deviennent mer (détroit, baie, mer intérieure).
 */
export function planZone(ctx: ZoneContext, zone: AreaGeometry, opts: ZoneOptions): Plan {
  const { mode } = opts
  const zb = rawBBox(zone)
  const changes: GeometryChange[] = []
  const affected: Affected[] = []
  const taken: AreaGeometry[] = []
  let gains: Record<string, number> = {}
  const warnings: string[] = []

  if (mode === 'annex' && !opts.target) throw new GeoOperationError('Choisissez le territoire qui reçoit la zone.')

  for (const t of ctx.world) {
    if (mode === 'annex' && t.id === opts.target!.id) continue
    if (!bboxOverlap(cachedBBox(t.geometry), zb)) continue
    const inter = intersect(t.geometry, zone)
    if (!inter) continue
    const ia = areaKm2(inter)
    if (ia < MIN_KM2) continue
    const rest = subtract(t.geometry, zone)
    const ta = safeArea(t.geometry)
    changes.push({ t, geometry: rest, keep: rest ? Math.max(0, 1 - ia / ta) : 0 })
    affected.push({ id: t.id, name: t.name, color: t.color, takenKm2: ia, removed: !rest })
    taken.push(inter)
    gains = addShares(gains, scaleShares(t.shares, Math.min(1, ia / ta)))
  }

  if (mode !== 'new-land' && !(mode === 'annex' && opts.includeSea) && !taken.length)
    throw new GeoOperationError(
      mode === 'submerge' ? 'La zone ne recouvre aucune terre.' : 'La zone ne recouvre aucune terre : choisissez « Nouvelle terre » pour créer une île.',
    )

  let { edits } = applyChanges(ctx.edits, changes)
  const plan: Plan = { edits, preview: [], areaKm2: 0, affected, warnings }

  if (mode === 'submerge') {
    edits = cutUnits(edits, ctx.units, zone)
    edits = cutWater(edits, ctx.water, zone)
    plan.edits = edits
    plan.preview = [zone]
    plan.areaKm2 = affected.reduce((s, a) => s + a.takenKm2, 0)
    if (affected.some((a) => a.removed)) warnings.push(`${affected.filter((a) => a.removed).map((a) => a.name).join(', ')} disparaît entièrement sous les eaux.`)
    return plan
  }

  if (mode === 'annex') {
    const target = opts.target!
    const parts = [target.geometry, ...taken]
    if (opts.includeSea) parts.push(zone)
    const geometry = unionAll(parts)
    if (!geometry) throw new GeoOperationError("L'annexion n'a produit aucune géométrie.")
    const r = applyChanges(edits, [{ t: target, geometry, keep: 1, gains }])
    plan.edits = r.edits
    plan.targetId = r.ids[target.id] ?? undefined
    plan.preview = [geometry]
    plan.areaKm2 = areaKm2(geometry) - areaKm2(target.geometry)
    if (partCount(geometry) > partCount(target.geometry)) warnings.push(`${target.name} gagne un territoire non contigu (exclave).`)
    return plan
  }

  // Nouveau territoire (terres seules) ou terre nouvelle (zone entière).
  const geometry = mode === 'new-land' ? zone : unionAll(taken)
  if (!geometry) throw new GeoOperationError('La zone ne contient aucune terre.')
  if (mode === 'new-land') edits = cutUnits(edits, ctx.units, zone)
  const r = addTerritory(edits, {
    name: opts.name ?? (mode === 'new-land' ? 'Nouvelle terre' : 'Nouveau territoire'),
    color: opts.color ?? contrastingColor(affected.map((a) => a.color)),
    geometry,
    origin: mode === 'new-land' ? 'land' : (opts.origin ?? 'zone'),
    shares: gains,
  })
  plan.edits = r.edits
  plan.createdId = r.territory.id
  plan.preview = [geometry]
  plan.areaKm2 = areaKm2(geometry)
  if (partCount(geometry) > 1 && mode === 'new-territory') warnings.push('Le nouveau territoire est discontinu (plusieurs morceaux de terre).')
  if (affected.some((a) => a.removed)) warnings.push(`${affected.filter((a) => a.removed).map((a) => a.name).join(', ')} est entièrement absorbé.`)
  return plan
}

/* --- Coupe par une ligne --------------------------------------------------- */

function lineCrossesPolygon(line: Position[], poly: Position[][]): boolean {
  for (const ring of poly)
    for (let i = 1; i < ring.length; i++)
      for (let j = 1; j < line.length; j++) if (segmentsCross(ring[i - 1], ring[i], line[j - 1], line[j])) return true
  return false
}

const DIRS = ['Est', 'Nord-Est', 'Nord', 'Nord-Ouest', 'Ouest', 'Sud-Ouest', 'Sud', 'Sud-Est']

/** « France du Nord », « Espagne de l'Est »… selon la position relative des morceaux. */
export function directionalName(name: string, from: Position, to: Position): string {
  const angle = (Math.atan2(to[1] - from[1], to[0] - from[0]) * 180) / Math.PI
  const dir = DIRS[(Math.round(angle / 45) + 8) % 8]
  return /^[AEIOUÉ]/.test(dir) ? `${name} de l'${dir}` : `${name} du ${dir}`
}

/**
 * Coupe un territoire (ou n'importe quelle surface) le long d'une ligne. La ligne est
 * prolongée en ligne droite à ses extrémités : il suffit qu'elle traverse le territoire.
 */
export function splitGeometry(geometry: AreaGeometry, rawLine: Position[]): [AreaGeometry, AreaGeometry] {
  const line = cleanLine(rawLine)
  if (line.length < 2) throw new GeoOperationError('Tracez une ligne d’au moins deux points.')
  const xs = line.map((p) => p[0]), ys = line.map((p) => p[1])
  const lb: BBox = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
  // Parties traversées (les autres, ex. outre-mer, restent du côté « reste »)
  const crossed = polygonsOf(geometry).filter((poly) => {
    const pb = rawBBox({ type: 'Polygon', coordinates: poly })
    return bboxOverlap(pb, lb) && lineCrossesPolygon(line, poly)
  })
  if (!crossed.length) throw new GeoOperationError('La ligne ne traverse pas ce territoire.')
  const area = rawBBox({ type: 'MultiPolygon', coordinates: crossed })
  const cutter = sidePolygon(line, area)
  const a = intersect(geometry, cutter)
  const b = subtract(geometry, cutter)
  const total = areaKm2(geometry)
  if (!a || !b || areaKm2(a) < total * 1e-4 || areaKm2(b) < total * 1e-4)
    throw new GeoOperationError('La ligne doit traverser le territoire de part en part.')
  return areaKm2(a) >= areaKm2(b) ? [a, b] : [b, a]
}

/** Nombre de morceaux d'au moins 1 km² (les éclats numériques ne comptent pas). */
function significantParts(g: AreaGeometry): number {
  return polygonsOf(g).filter((p) => areaKm2({ type: 'Polygon', coordinates: p }) >= 1).length
}

export function planSplit(ctx: ZoneContext, t: Territory, line: Position[]): Plan {
  const [keep, other] = splitGeometry(t.geometry, line)
  const ta = safeArea(t.geometry)
  const ka = areaKm2(keep), oa = areaKm2(other)
  const r1 = applyChanges(ctx.edits, [{ t, geometry: keep, keep: ka / ta }])
  const r2 = addTerritory(r1.edits, {
    name: directionalName(t.name, labelPoint(keep), labelPoint(other)),
    color: contrastingColor([t.color]),
    geometry: other,
    origin: 'split',
    shares: scaleShares(t.shares, oa / ta),
  })
  return {
    edits: r2.edits,
    preview: [keep, other],
    createdId: r2.territory.id,
    targetId: r1.ids[t.id] ?? undefined,
    areaKm2: oa,
    affected: [{ id: t.id, name: t.name, color: t.color, takenKm2: oa, removed: false }],
    // Une coupe nette ajoute exactement un morceau ; au-delà, la ligne a fragmenté le territoire.
    warnings: significantParts(other) + significantParts(keep) > significantParts(t.geometry) + 1 ? ['La ligne découpe le territoire en plusieurs fragments.'] : [],
  }
}

/** Détroit / bras de mer : une bande de largeur donnée le long du tracé est submergée. */
export function planStrait(ctx: ZoneContext, line: Position[], widthKm: number): Plan {
  return planZone(ctx, bufferLine(line, widthKm), { mode: 'submerge' })
}
