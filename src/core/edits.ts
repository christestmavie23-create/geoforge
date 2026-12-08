import type { BaseData, CustomTerritory, EditState, Member, StyleOverride, Territory } from './types'
import { EMPTY_EDITS } from './types'
import { GeoOperationError, mergeGeometries, type MergeReport } from '../geo/merge'
import { isHexColor } from './palette'

/**
 * Opérations d'édition : fonctions pures EditState → EditState.
 * Chaque opération produit un nouvel état (les anciens restent intacts), ce qui rend
 * l'annulation/rétablissement trivial et fiable.
 */

export function newId(): string {
  const rnd =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10)
  return `c-${Date.now().toString(36)}-${rnd}`
}

function cleanName(name: string): string {
  const n = name.trim().replace(/\s+/g, ' ')
  if (!n) throw new GeoOperationError('Le nom ne peut pas être vide.')
  if (n.length > 80) throw new GeoOperationError('Le nom est trop long (80 caractères maximum).')
  return n
}

function checkColor(color: string): string {
  if (!isHexColor(color)) throw new GeoOperationError(`Couleur invalide : ${color}`)
  return color.toLowerCase()
}

/** Renomme / recolore un territoire (d'origine ou créé). */
export function restyle(edits: EditState, t: Territory, patch: StyleOverride): EditState {
  const clean: StyleOverride = {}
  if (patch.name !== undefined) clean.name = cleanName(patch.name)
  if (patch.color !== undefined) clean.color = checkColor(patch.color)

  if (t.source === 'custom') {
    const c = edits.custom[t.id]
    if (!c) throw new GeoOperationError('Territoire introuvable.')
    return { ...edits, custom: { ...edits.custom, [t.id]: { ...c, ...clean } } }
  }
  const prev = edits.overrides[t.id] ?? {}
  const next = { ...prev, ...clean }
  // Si on revient exactement à la valeur d'origine, on retire la surcharge.
  if (next.name === t.base?.name) delete next.name
  return { ...edits, overrides: { ...edits.overrides, [t.id]: next } }
}

/** Retire les retouches (nom, couleur) d'un territoire d'origine. */
export function resetStyle(edits: EditState, id: string): EditState {
  if (!edits.overrides[id]) return edits
  const overrides = { ...edits.overrides }
  delete overrides[id]
  return { ...edits, overrides }
}

export interface MergeOptions {
  name: string
  color: string
}

/** Calcule la fusion sans modifier l'état (aperçu). */
export function previewMerge(territories: Territory[]): MergeReport {
  if (territories.length < 2) throw new GeoOperationError('Sélectionnez au moins deux territoires à fusionner.')
  return mergeGeometries(territories.map((t) => t.geometry))
}

/**
 * Fusionne plusieurs territoires en un nouveau territoire.
 * Les territoires d'origine sont « absorbés » (masqués, mais conservés intacts) ;
 * les territoires créés fusionnés deviennent des membres du nouveau territoire.
 */
export function merge(
  edits: EditState,
  territories: Territory[],
  options: MergeOptions,
  report: MergeReport = previewMerge(territories),
): { edits: EditState; territory: CustomTerritory } {
  const ids = new Set(territories.map((t) => t.id))
  if (ids.size !== territories.length) throw new GeoOperationError('Un même territoire est sélectionné deux fois.')

  const members: Member[] = []
  const baseIds: string[] = []
  const custom = { ...edits.custom }
  let customOrder = edits.customOrder
  const absorbed = { ...edits.absorbed }
  const id = newId()

  for (const t of territories) {
    if (t.source === 'base') {
      if (edits.absorbed[t.id]) throw new GeoOperationError(`« ${t.name} » a déjà été fusionné.`)
      members.push({ type: 'base', id: t.id })
      baseIds.push(t.id)
    } else {
      const c = edits.custom[t.id]
      if (!c) throw new GeoOperationError(`Territoire introuvable : ${t.name}`)
      members.push({ type: 'custom', territory: c })
      baseIds.push(...c.baseIds)
      delete custom[t.id]
      customOrder = customOrder.filter((x) => x !== t.id)
    }
  }
  for (const b of baseIds) absorbed[b] = id

  const territory: CustomTerritory = {
    id,
    name: cleanName(options.name),
    color: checkColor(options.color),
    geometry: report.geometry,
    createdAt: new Date().toISOString(),
    origin: 'merge',
    members,
    baseIds,
  }
  custom[id] = territory
  return { edits: { ...edits, custom, absorbed, customOrder: [...customOrder, id] }, territory }
}

/**
 * Dissocie un territoire créé : il est remplacé par ses composants directs, tels qu'ils
 * étaient au moment de la fusion (y compris leurs noms et couleurs).
 */
export function dissolve(edits: EditState, id: string): { edits: EditState; restored: string[] } {
  const c = edits.custom[id]
  if (!c) throw new GeoOperationError('Seuls les territoires créés peuvent être dissociés.')
  const custom = { ...edits.custom }
  delete custom[id]
  const absorbed = { ...edits.absorbed }
  const restored: string[] = []
  const order = edits.customOrder.filter((x) => x !== id)
  for (const m of c.members) {
    if (m.type === 'base') {
      delete absorbed[m.id]
      restored.push(m.id)
    } else {
      custom[m.territory.id] = m.territory
      for (const b of m.territory.baseIds) absorbed[b] = m.territory.id
      order.push(m.territory.id)
      restored.push(m.territory.id)
    }
  }
  return { edits: { ...edits, custom, absorbed, customOrder: order }, restored }
}

export function resetAll(): EditState {
  return EMPTY_EDITS
}

/** Nom proposé par défaut pour une fusion. */
export function suggestMergeName(territories: Territory[]): string {
  const names = territories.map((t) => t.name)
  if (names.length === 2) return `${names[0]}-${names[1]}`
  if (names.length <= 4) return `Union ${names.slice(0, -1).join(', ')} et ${names[names.length - 1]}`
  return `Fédération de ${names[0]}`
}

/** Vérifie la cohérence d'un état chargé (fichier importé, sauvegarde ancienne…). */
export function validateEdits(raw: unknown, base: BaseData): EditState {
  if (!raw || typeof raw !== 'object') throw new Error('Format de projet invalide.')
  const e = raw as EditState
  if (typeof e.overrides !== 'object' || typeof e.absorbed !== 'object' || typeof e.custom !== 'object' || !Array.isArray(e.customOrder))
    throw new Error('Format de projet invalide : champs manquants.')
  for (const id of Object.keys(e.absorbed)) {
    if (!base.territories.has(id)) throw new Error(`Territoire d'origine inconnu dans le projet : ${id}`)
    if (!e.custom[e.absorbed[id]]) throw new Error(`Projet incohérent : ${id} est absorbé par un territoire absent.`)
  }
  for (const id of e.customOrder) {
    const c = e.custom[id]
    if (!c || !c.geometry || !['Polygon', 'MultiPolygon'].includes(c.geometry.type))
      throw new Error(`Projet incohérent : territoire créé ${id} invalide.`)
  }
  return e
}
