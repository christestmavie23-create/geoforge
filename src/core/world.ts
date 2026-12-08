import type { BaseData, CustomTerritory, EditState, Territory } from './types'
import { paletteColor } from './palette'

/**
 * Calcule la carte « effective » : données d'origine + modifications.
 * Les données d'origine ne sont jamais altérées.
 */
export function buildWorld(base: BaseData, edits: EditState, paletteId: string): Territory[] {
  const out: Territory[] = []
  for (const id of base.order) {
    if (edits.absorbed[id]) continue
    const b = base.territories.get(id)!
    const o = edits.overrides[id]
    out.push({
      id,
      name: o?.name ?? b.info.name,
      color: o?.color ?? paletteColor(paletteId, b.info.color),
      geometry: b.geometry,
      source: 'base',
      baseIds: [id],
      base: b.info,
      modified: !!o,
    })
  }
  for (const id of edits.customOrder) {
    const c = edits.custom[id]
    if (c) out.push(customToTerritory(c))
  }
  return out
}

export function customToTerritory(c: CustomTerritory): Territory {
  return {
    id: c.id,
    name: c.name,
    color: c.color,
    geometry: c.geometry,
    source: 'custom',
    baseIds: c.baseIds,
    custom: c,
    modified: true,
  }
}

/** Somme des populations d'origine (si toutes connues). */
export function populationOf(base: BaseData, t: Territory): { value: number; complete: boolean } {
  let value = 0
  let complete = true
  for (const id of t.baseIds) {
    const p = base.territories.get(id)?.info.pop
    if (p === undefined) complete = false
    else value += p
  }
  return { value, complete }
}

export function capitalsOf(base: BaseData, t: Territory): { name: string; coordinates: [number, number] }[] {
  const ids = new Set(t.baseIds)
  return base.cities.features
    .filter((f) => f.properties.capital === 1 && ids.has(f.properties.country))
    .map((f) => ({ name: f.properties.name, coordinates: f.geometry.coordinates as [number, number] }))
}
