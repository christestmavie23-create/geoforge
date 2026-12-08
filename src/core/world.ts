import type { BaseData, CustomTerritory, CustomUnit, CustomWater, EditState, Territory, Unit, UnitStore, Water } from './types'
import { paletteColor } from './palette'
import { cachedBBox } from '../geo/clip'
import { pointInGeometry } from '../geo/vertices'

/**
 * Calcule la carte « effective » : données d'origine + modifications.
 * Les données d'origine ne sont jamais altérées.
 */
export function buildWorld(base: BaseData, edits: EditState, paletteId: string): Territory[] {
  const out: Territory[] = []
  for (const id of base.order) {
    if (edits.hidden[id]) continue
    const b = base.territories.get(id)!
    const o = edits.overrides[id]
    out.push({
      id,
      name: o?.name ?? b.info.name,
      color: o?.color ?? paletteColor(paletteId, b.info.color),
      geometry: b.geometry,
      source: 'base',
      baseIds: [id],
      shares: { [id]: 1 },
      base: b.info,
      modified: !!o,
    })
  }
  for (const id of edits.customOrder) {
    const c = edits.custom[id]
    if (c) out.push(customToTerritory(c, base))
  }
  return out
}

export function customToTerritory(c: CustomTerritory, base?: BaseData): Territory {
  return {
    id: c.id,
    name: c.name,
    color: c.color,
    geometry: c.geometry,
    source: 'custom',
    baseIds: Object.keys(c.shares),
    shares: c.shares,
    base: c.primary ? base?.territories.get(c.primary)?.info : undefined,
    custom: c,
    modified: true,
  }
}

/** Subdivisions effectives : unités d'origine des pays chargés + unités créées. */
export function buildUnits(store: UnitStore, edits: EditState): Unit[] {
  const out: Unit[] = []
  const l = edits.units
  for (const cu of store.values())
    for (const u of cu.units) {
      if (l.hidden[u.info.id]) continue
      out.push({
        id: u.info.id,
        name: l.overrides[u.info.id]?.name ?? u.info.name,
        geometry: u.geometry,
        source: 'base',
        country: u.country,
        base: u.info,
        modified: !!l.overrides[u.info.id],
      })
    }
  for (const id of l.order) {
    const c = l.custom[id]
    if (c) out.push(customToUnit(c))
  }
  return out
}

export function customToUnit(c: CustomUnit): Unit {
  return { id: c.id, name: c.name, geometry: c.geometry, source: 'custom', country: c.country, custom: c, modified: true }
}

export function buildWater(base: BaseData, edits: EditState): Water[] {
  const out: Water[] = []
  const l = edits.water
  const push = (id: string, name: string, kind: Water['kind'], geometry: Water['geometry']) => {
    if (l.hidden[id]) return
    out.push({ id, name: l.overrides[id]?.name ?? name, kind, geometry, source: 'base', modified: !!l.overrides[id] })
  }
  for (const f of base.lakes.features) push(f.properties.id, f.properties.name, 'lake', f.geometry)
  for (const f of base.rivers.features) push(f.properties.id, f.properties.name, 'river', f.geometry)
  for (const id of l.order) {
    const c = l.custom[id]
    if (c) out.push(customToWater(c))
  }
  return out
}

export function customToWater(c: CustomWater): Water {
  return { id: c.id, name: c.name, kind: c.kind, geometry: c.geometry, source: 'custom', custom: c, modified: true }
}

/** Population estimée : somme des populations d'origine au prorata des parts de superficie. */
export function populationOf(base: BaseData, t: Territory): { value: number; complete: boolean; estimated: boolean } {
  let value = 0
  let complete = true
  let estimated = false
  for (const [id, share] of Object.entries(t.shares)) {
    const p = base.territories.get(id)?.info.pop
    if (p === undefined) complete = false
    else value += p * share
    if (Math.abs(share - 1) > 1e-6) estimated = true
  }
  return { value: Math.round(value), complete, estimated }
}

/** Capitales situées dans le territoire (test géométrique, valable après toute modification). */
export function capitalsOf(base: BaseData, t: Territory): { name: string; coordinates: [number, number] }[] {
  const [x0, y0, x1, y1] = cachedBBox(t.geometry)
  return base.cities.features
    .filter((f) => {
      if (f.properties.capital !== 1) return false
      const [x, y] = f.geometry.coordinates
      return x >= x0 && x <= x1 && y >= y0 && y <= y1 && pointInGeometry(f.geometry.coordinates, t.geometry)
    })
    .map((f) => ({ name: f.properties.name, coordinates: f.geometry.coordinates as [number, number] }))
}

/** Territoire contenant un point (le premier trouvé). */
export function territoryAt(world: Territory[], pt: [number, number]): Territory | undefined {
  return world.find((t) => {
    const [x0, y0, x1, y1] = cachedBBox(t.geometry)
    return pt[0] >= x0 && pt[0] <= x1 && pt[1] >= y0 && pt[1] <= y1 && pointInGeometry(pt, t.geometry)
  })
}
