import type { AreaGeometry, CustomTerritory, EditState, Member, StyleOverride, Territory, TerritoryOrigin } from './types'
import { EMPTY_EDITS } from './types'
import { GeoOperationError, mergeGeometries, type MergeReport } from '../geo/merge'
import { areaKm2 } from '../geo/measure'
import { isHexColor, SWATCHES } from './palette'

/**
 * Opérations d'édition des territoires : fonctions pures EditState → EditState.
 * Chaque opération produit un nouvel état (les anciens restent intacts), ce qui rend
 * l'annulation/rétablissement trivial et fiable.
 */

export function newId(prefix = 'c'): string {
  const rnd =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10)
  return `${prefix}-${Date.now().toString(36)}-${rnd}`
}

export function cleanName(name: string): string {
  const n = name.trim().replace(/\s+/g, ' ')
  if (!n) throw new GeoOperationError('Le nom ne peut pas être vide.')
  if (n.length > 80) throw new GeoOperationError('Le nom est trop long (80 caractères maximum).')
  return n
}

export function checkColor(color: string): string {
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

/* --- Parts de superficie (estimation de population) ----------------------- */

export function scaleShares(shares: Record<string, number>, k: number): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [id, s] of Object.entries(shares)) if (s * k > 1e-7) out[id] = Math.min(1, s * k)
  return out
}

export function addShares(...all: Record<string, number>[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const sh of all) for (const [id, s] of Object.entries(sh)) out[id] = Math.min(1, (out[id] ?? 0) + s)
  return out
}

/* --- Application générique de changements géométriques --------------------- */

export interface GeometryChange {
  t: Territory
  /** Nouvelle géométrie ; null = le territoire disparaît. */
  geometry: AreaGeometry | null
  /** Fraction de son ancienne surface que le territoire conserve. */
  keep: number
  /** Parts reçues d'autres territoires. */
  gains?: Record<string, number>
}

/**
 * Applique des changements de géométrie à des territoires existants. Un territoire d'origine
 * modifié est remplacé par un territoire dérivé qui garde son nom, sa couleur et son identité
 * (`primary`). Un territoire fusionné dont la géométrie change n'est plus dissociable.
 * Renvoie la correspondance ancien identifiant → nouvel identifiant (null si supprimé).
 */
export function applyChanges(
  edits: EditState,
  changes: GeometryChange[],
): { edits: EditState; ids: Record<string, string | null> } {
  const hidden = { ...edits.hidden }
  const custom = { ...edits.custom }
  let order = [...edits.customOrder]
  const ids: Record<string, string | null> = {}
  for (const ch of changes) {
    const { t } = ch
    const shares = addShares(scaleShares(t.shares, ch.keep), ch.gains ?? {})
    if (t.source === 'base') {
      hidden[t.id] = true
      if (!ch.geometry) {
        ids[t.id] = null
        continue
      }
      const id = newId()
      custom[id] = {
        id,
        name: t.name,
        color: t.color,
        geometry: ch.geometry,
        createdAt: new Date().toISOString(),
        origin: 'reshape',
        primary: t.id,
        members: [],
        shares,
      }
      order.push(id)
      ids[t.id] = id
    } else {
      const c = custom[t.id]
      if (!c) throw new GeoOperationError(`Territoire introuvable : ${t.name}`)
      if (!ch.geometry) {
        delete custom[t.id]
        order = order.filter((x) => x !== t.id)
        ids[t.id] = null
        continue
      }
      custom[t.id] = { ...c, geometry: ch.geometry, shares, members: [] }
      ids[t.id] = t.id
    }
  }
  return { edits: { ...edits, hidden, custom, customOrder: order }, ids }
}

/** Ajoute un territoire créé. */
export function addTerritory(
  edits: EditState,
  init: { name: string; color: string; geometry: AreaGeometry; origin: TerritoryOrigin; shares: Record<string, number>; primary?: string },
): { edits: EditState; territory: CustomTerritory } {
  const id = newId()
  const territory: CustomTerritory = {
    id,
    name: cleanName(init.name),
    color: checkColor(init.color),
    geometry: init.geometry,
    createdAt: new Date().toISOString(),
    origin: init.origin,
    primary: init.primary,
    members: [],
    shares: init.shares,
  }
  return {
    edits: { ...edits, custom: { ...edits.custom, [id]: territory }, customOrder: [...edits.customOrder, id] },
    territory,
  }
}

/** Patch du nom et de la couleur d'un territoire créé (dialogues : aperçu puis validation). */
export function finalizeTerritory(edits: EditState, id: string, name: string, color: string): EditState {
  const c = edits.custom[id]
  if (!c) return edits
  return { ...edits, custom: { ...edits.custom, [id]: { ...c, name: cleanName(name), color: checkColor(color) } } }
}

/* --- Fusion / dissociation ------------------------------------------------ */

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
 * Les territoires d'origine sont masqués (mais conservés intacts) ;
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
  const custom = { ...edits.custom }
  let customOrder = edits.customOrder
  const hidden = { ...edits.hidden }
  const id = newId()

  for (const t of territories) {
    if (t.source === 'base') {
      if (edits.hidden[t.id]) throw new GeoOperationError(`« ${t.name} » a déjà été fusionné.`)
      members.push({ type: 'base', id: t.id })
      hidden[t.id] = true
    } else {
      const c = edits.custom[t.id]
      if (!c) throw new GeoOperationError(`Territoire introuvable : ${t.name}`)
      members.push({ type: 'custom', territory: c })
      delete custom[t.id]
      customOrder = customOrder.filter((x) => x !== t.id)
    }
  }

  const territory: CustomTerritory = {
    id,
    name: cleanName(options.name),
    color: checkColor(options.color),
    geometry: report.geometry,
    createdAt: new Date().toISOString(),
    origin: 'merge',
    members,
    shares: addShares(...territories.map((t) => t.shares)),
  }
  custom[id] = territory
  return { edits: { ...edits, custom, hidden, customOrder: [...customOrder, id] }, territory }
}

/**
 * Dissocie un territoire fusionné : il est remplacé par ses composants directs, tels qu'ils
 * étaient au moment de la fusion (y compris leurs noms et couleurs).
 */
export function dissolve(edits: EditState, id: string): { edits: EditState; restored: string[] } {
  const c = edits.custom[id]
  if (!c) throw new GeoOperationError('Seuls les territoires créés peuvent être dissociés.')
  if (!c.members.length)
    throw new GeoOperationError(
      'Ce territoire ne peut plus être dissocié : ses frontières ont été modifiées après la fusion. Utilisez l’historique (Ctrl+Z).',
    )
  const custom = { ...edits.custom }
  delete custom[id]
  const hidden = { ...edits.hidden }
  const restored: string[] = []
  const order = edits.customOrder.filter((x) => x !== id)
  for (const m of c.members) {
    if (m.type === 'base') {
      delete hidden[m.id]
      restored.push(m.id)
    } else {
      custom[m.territory.id] = m.territory
      order.push(m.territory.id)
      restored.push(m.territory.id)
    }
  }
  return { edits: { ...edits, custom, hidden, customOrder: order }, restored }
}

export function resetAll(): EditState {
  return EMPTY_EDITS
}

/** Nom proposé par défaut pour une fusion. */
export function suggestMergeName(territories: { name: string }[]): string {
  const names = territories.map((t) => t.name)
  if (names.length === 2) return `${names[0]}-${names[1]}`
  if (names.length <= 4) return `Union ${names.slice(0, -1).join(', ')} et ${names[names.length - 1]}`
  return `Fédération de ${names[0]}`
}

/* --- Couleurs ------------------------------------------------------------- */

function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/** Couleur du nuancier la plus éloignée des couleurs données (nouveau territoire lisible). */
export function contrastingColor(avoid: string[]): string {
  const av = avoid.filter(isHexColor).map(rgb)
  let best = SWATCHES[0]
  let bestD = -1
  for (const s of SWATCHES.slice(0, 13)) {
    const c = rgb(s)
    const d = av.length ? Math.min(...av.map((a) => (a[0] - c[0]) ** 2 + (a[1] - c[1]) ** 2 + (a[2] - c[2]) ** 2)) : 0
    if (d > bestD) {
      bestD = d
      best = s
    }
  }
  return best
}

/** Superficie, avec garde contre la division par zéro. */
export const safeArea = (g: AreaGeometry | null | undefined) => (g ? Math.max(areaKm2(g), 1e-9) : 1e-9)
