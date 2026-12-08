import type { BaseData, CustomTerritory, EditState, Member } from './types'
import { emptyLayer } from './types'

/**
 * Lecture et migration des projets enregistrés.
 *  - schéma 1 (phase 1) : `absorbed` (base → territoire créé), `baseIds` sur les territoires créés ;
 *  - schéma 2 : `hidden`, parts de superficie `shares`, subdivisions et eau.
 */

interface V1Custom {
  id: string
  name: string
  color: string
  geometry: CustomTerritory['geometry']
  createdAt: string
  origin: 'merge'
  members: ({ type: 'base'; id: string } | { type: 'custom'; territory: V1Custom })[]
  baseIds: string[]
}

function migrateCustom(c: V1Custom): CustomTerritory {
  const members: Member[] = c.members.map((m) => (m.type === 'base' ? m : { type: 'custom', territory: migrateCustom(m.territory) }))
  return {
    id: c.id,
    name: c.name,
    color: c.color,
    geometry: c.geometry,
    createdAt: c.createdAt,
    origin: 'merge',
    members,
    shares: Object.fromEntries(c.baseIds.map((id) => [id, 1])),
  }
}

export function migrateEdits(raw: unknown): EditState {
  if (!raw || typeof raw !== 'object') throw new Error('Format de projet invalide.')
  const e = raw as Record<string, unknown>
  if ('absorbed' in e) {
    const custom: Record<string, CustomTerritory> = {}
    for (const [id, c] of Object.entries(e.custom as Record<string, V1Custom>)) custom[id] = migrateCustom(c)
    return {
      overrides: (e.overrides as EditState['overrides']) ?? {},
      hidden: Object.fromEntries(Object.keys(e.absorbed as object).map((id) => [id, true as const])),
      custom,
      customOrder: (e.customOrder as string[]) ?? [],
      units: emptyLayer(),
      water: emptyLayer(),
    }
  }
  return {
    ...(e as unknown as EditState),
    units: (e.units as EditState['units']) ?? emptyLayer(),
    water: (e.water as EditState['water']) ?? emptyLayer(),
  }
}

/** Vérifie la cohérence d'un état chargé (fichier importé, sauvegarde ancienne…). */
export function validateEdits(raw: unknown, base: BaseData): EditState {
  const e = migrateEdits(raw)
  if (typeof e.overrides !== 'object' || typeof e.hidden !== 'object' || typeof e.custom !== 'object' || !Array.isArray(e.customOrder))
    throw new Error('Format de projet invalide : champs manquants.')
  for (const id of Object.keys(e.hidden))
    if (!base.territories.has(id)) throw new Error(`Territoire d'origine inconnu dans le projet : ${id}`)
  for (const id of e.customOrder) {
    const c = e.custom[id]
    if (!c || !c.geometry || !['Polygon', 'MultiPolygon'].includes(c.geometry.type))
      throw new Error(`Projet incohérent : territoire créé ${id} invalide.`)
    if (!c.shares || typeof c.shares !== 'object') throw new Error(`Projet incohérent : territoire créé ${id} sans composition.`)
  }
  for (const layer of [e.units, e.water]) {
    if (typeof layer.custom !== 'object' || !Array.isArray(layer.order)) throw new Error('Format de projet invalide : couche incomplète.')
    for (const id of layer.order) if (!layer.custom[id]?.geometry) throw new Error(`Projet incohérent : entité ${id} invalide.`)
  }
  return e
}
