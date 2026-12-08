import type { Position } from 'geojson'
import type { AreaGeometry, CustomUnit, EditState, Territory, Unit, UnitStore } from './types'
import { cleanName, newId } from './edits'
import { directionalName, planZone, splitGeometry, type Plan, type ZoneContext } from './reshape'
import { applyUnitGeometries } from './vertexOps'
import { mergeGeometries, type MergeReport } from '../geo/merge'
import { bboxOverlap, cachedBBox, GeoOperationError, intersect, rawBBox, subtract, unionAll } from '../geo/clip'
import { areaKm2, labelPoint } from '../geo/measure'

/** Opérations sur les subdivisions administratives. */

export function renameUnit(edits: EditState, u: Unit, name: string): EditState {
  const n = cleanName(name)
  const l = edits.units
  if (u.source === 'custom') return { ...edits, units: { ...l, custom: { ...l.custom, [u.id]: { ...l.custom[u.id], name: n } } } }
  const overrides = { ...l.overrides }
  if (n === u.base?.name) delete overrides[u.id]
  else overrides[u.id] = { name: n }
  return { ...edits, units: { ...l, overrides } }
}

export function previewMergeUnits(units: Unit[]): MergeReport {
  return mergeGeometries(units.map((u) => u.geometry), 'subdivisions')
}

function baseIdsOf(u: Unit): string[] {
  return u.source === 'base' ? [u.id] : u.custom!.baseIds
}

/** Fusionne des subdivisions (suppression de limites internes). */
export function mergeUnits(
  edits: EditState,
  units: Unit[],
  name: string,
  report: MergeReport = previewMergeUnits(units),
  origin: CustomUnit['origin'] = 'merge',
): { edits: EditState; unit: CustomUnit } {
  const l = edits.units
  const hidden = { ...l.hidden }
  const custom = { ...l.custom }
  let order = l.order
  const members: CustomUnit['members'] = []
  for (const u of units) {
    if (u.source === 'base') {
      hidden[u.id] = true
      members.push({ type: 'base', id: u.id })
    } else {
      members.push({ type: 'custom', unit: custom[u.id] })
      delete custom[u.id]
      order = order.filter((x) => x !== u.id)
    }
  }
  const id = newId('u')
  // Pays d'origine : celui de la plus grande subdivision
  const main = [...units].sort((a, b) => areaKm2(b.geometry) - areaKm2(a.geometry))[0]
  const unit: CustomUnit = {
    id,
    name: cleanName(name),
    geometry: report.geometry,
    country: main.country,
    origin,
    type: origin === 'region' ? 'Région' : undefined,
    members,
    baseIds: units.flatMap(baseIdsOf),
  }
  custom[id] = unit
  return { edits: { ...edits, units: { ...l, hidden, custom, order: [...order, id] } }, unit }
}

/** Dissocie une subdivision fusionnée (ou un regroupement régional). */
export function dissolveUnit(edits: EditState, id: string): { edits: EditState; restored: string[] } {
  const l = edits.units
  const c = l.custom[id]
  if (!c || !c.members.length) throw new GeoOperationError('Cette subdivision ne résulte pas d’une fusion encore dissociable.')
  const hidden = { ...l.hidden }
  const custom = { ...l.custom }
  delete custom[id]
  const order = l.order.filter((x) => x !== id)
  const restored: string[] = []
  for (const m of c.members) {
    if (m.type === 'base') {
      delete hidden[m.id]
      restored.push(m.id)
    } else {
      custom[m.unit.id] = m.unit
      order.push(m.unit.id)
      restored.push(m.unit.id)
    }
  }
  return { edits: { ...edits, units: { ...l, hidden, custom, order } }, restored }
}

/** Coupe une subdivision en deux le long d'une ligne. */
export function planSplitUnit(edits: EditState, u: Unit, line: Position[]): { edits: EditState; ids: [string, string]; preview: AreaGeometry[] } {
  const [a, b] = splitGeometry(u.geometry, line)
  let next = applyUnitGeometries(edits, [{ unit: u, geometry: null }])
  const l = next.units
  const mk = (geometry: AreaGeometry, name: string): CustomUnit => ({
    id: newId('u'),
    name,
    geometry,
    country: u.country,
    origin: 'split',
    type: u.base?.type ?? u.custom?.type,
    members: [],
    baseIds: baseIdsOf(u),
  })
  const ua = mk(a, u.name)
  const ub = mk(b, directionalName(u.name, labelPoint(a), labelPoint(b)))
  next = {
    ...next,
    units: { ...l, custom: { ...l.custom, [ua.id]: ua, [ub.id]: ub }, order: [...l.order, ua.id, ub.id] },
  }
  return { edits: next, ids: [ua.id, ub.id], preview: [a, b] }
}

/**
 * Réattribue une zone dessinée à une subdivision : les portions des autres subdivisions
 * comprises dans la zone rejoignent la subdivision cible (frontières internes).
 */
export function planUnitZone(edits: EditState, units: Unit[], target: Unit, zone: AreaGeometry): { edits: EditState; preview: AreaGeometry; takenKm2: number } {
  const zb = rawBBox(zone)
  const items: { unit: Unit; geometry: AreaGeometry | null }[] = []
  const taken: AreaGeometry[] = []
  for (const u of units) {
    if (u.id === target.id || !bboxOverlap(cachedBBox(u.geometry), zb)) continue
    const inter = intersect(u.geometry, zone)
    if (!inter || areaKm2(inter) < 0.05) continue
    taken.push(inter)
    items.push({ unit: u, geometry: subtract(u.geometry, zone) })
  }
  if (!taken.length) throw new GeoOperationError('La zone ne recouvre aucune autre subdivision.')
  const geometry = unionAll([target.geometry, ...taken])!
  items.push({ unit: target, geometry })
  let next = applyUnitGeometries(edits, items)
  // Conserver le nom de la cible (une unité d'origine devient dérivée avec le même nom)
  return { edits: next, preview: geometry, takenKm2: taken.reduce((s, g) => s + areaKm2(g), 0) }
}

/** Une subdivision devient un territoire indépendant (ses frontières deviennent nationales). */
export function planDetachUnit(ctx: ZoneContext, u: Unit, color?: string): Plan {
  return planZone(ctx, u.geometry, { mode: 'new-territory', name: u.name, color, origin: 'unit' })
}

/** Une subdivision change de pays : elle est rattachée au territoire choisi. */
export function planAttachUnit(ctx: ZoneContext, u: Unit, target: Territory): Plan {
  return planZone(ctx, u.geometry, { mode: 'annex', target })
}

/**
 * Regroupe les subdivisions d'un pays selon leur région (départements → régions…).
 * Seules les régions dont toutes les unités sont intactes sont regroupées.
 */
export function groupRegions(
  edits: EditState,
  store: UnitStore,
  units: Unit[],
  country: string,
  /** Territoire qui contient chaque subdivision : une région partagée entre deux territoires n'est pas regroupée. */
  ownerOf?: (u: Unit) => string | undefined,
): { edits: EditState; grouped: number; skipped: string[] } {
  const cu = store.get(country)
  if (!cu || !cu.regions.length) throw new GeoOperationError('Aucun niveau régional n’est disponible pour ce pays.')
  const present = new Map(units.filter((u) => u.source === 'base').map((u) => [u.id, u]))
  let next = edits
  let grouped = 0
  const skipped: string[] = []
  for (const reg of cu.regions) {
    const members = reg.units.map((id) => present.get(id))
    if (members.some((m) => !m) || (ownerOf && new Set(members.map((m) => ownerOf(m!))).size > 1)) {
      skipped.push(reg.name)
      continue
    }
    if (members.length < 2) continue
    const report: MergeReport = {
      geometry: reg.geometry,
      areaKm2: areaKm2(reg.geometry),
      inputAreaKm2: 0,
      removedBorderKm: 0,
      parts: 0,
      inputParts: 0,
      slivers: 0,
      warnings: [],
    }
    next = mergeUnits(next, members as Unit[], reg.name, report, 'region').edits
    grouped++
  }
  if (!grouped) throw new GeoOperationError('Aucune région n’a pu être regroupée (subdivisions déjà modifiées ?).')
  return { edits: next, grouped, skipped }
}
