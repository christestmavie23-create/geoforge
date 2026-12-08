import type { BaseData, Layer, Territory, Unit, Water } from '../core/types'
import type { DrawSpec } from '../map/draw'
import type { IconName } from './Icon'

/** Catalogue des outils : libellés, icônes, tracé éventuel et conditions d'utilisation. */

export type ToolId =
  | 'merge'
  | 'split'
  | 'zone'
  | 'island'
  | 'strait'
  | 'vertex'
  | 'dissolve'
  | 'unit-merge'
  | 'unit-split'
  | 'unit-zone'
  | 'unit-detach'
  | 'unit-attach'
  | 'unit-regions'
  | 'lake'
  | 'river'
  | 'canal'
  | 'lake-add'
  | 'lake-remove'
  | 'lake-merge'
  | 'delete'

export interface Sel {
  layer: Layer
  territories: Territory[]
  units: Unit[]
  water: Water[]
}

export interface ToolDef {
  id: ToolId
  label: string
  icon: IconName
  title: string
  /** Outil qui commence par un tracé sur la carte. */
  draw?: DrawSpec
  /** Consigne affichée pendant le tracé ({name} = élément sélectionné). */
  instruction?: string
}

export const TOOLS: Record<ToolId, ToolDef> = {
  merge: { id: 'merge', label: 'Fusionner', icon: 'merge', title: 'Fusionner les territoires sélectionnés (F)' },
  split: {
    id: 'split',
    label: 'Couper',
    icon: 'scissors',
    title: 'Couper le territoire sélectionné le long d’une ligne',
    draw: { type: 'line' },
    instruction: 'Tracez une ligne qui traverse {name} de part en part.',
  },
  zone: {
    id: 'zone',
    label: 'Zone',
    icon: 'zone',
    title: 'Dessiner une zone : nouveau territoire, annexion, submersion…',
    draw: { type: 'polygon' },
    instruction: 'Dessinez la zone. Fermez-la en cliquant sur le premier point ou par un double-clic.',
  },
  island: {
    id: 'island',
    label: 'Île',
    icon: 'island',
    title: 'Créer une île ou gagner des terres sur la mer',
    draw: { type: 'polygon' },
    instruction: 'Dessinez le contour de la nouvelle terre, en pleine mer ou contre une côte.',
  },
  strait: {
    id: 'strait',
    label: 'Détroit',
    icon: 'wave',
    title: 'Percer un détroit ou un bras de mer à travers les terres',
    draw: { type: 'line' },
    instruction: 'Tracez l’axe du détroit, d’une mer à l’autre.',
  },
  vertex: { id: 'vertex', label: 'Contours', icon: 'vertex', title: 'Modifier les contours sommet par sommet' },
  dissolve: { id: 'dissolve', label: 'Dissocier', icon: 'split', title: 'Rétablir les éléments qui composent une fusion' },

  'unit-merge': { id: 'unit-merge', label: 'Fusionner', icon: 'merge', title: 'Fusionner les subdivisions sélectionnées (F)' },
  'unit-split': {
    id: 'unit-split',
    label: 'Couper',
    icon: 'scissors',
    title: 'Diviser la subdivision le long d’une nouvelle limite',
    draw: { type: 'line' },
    instruction: 'Tracez la nouvelle limite à travers {name}.',
  },
  'unit-zone': {
    id: 'unit-zone',
    label: 'Limite',
    icon: 'zone',
    title: 'Déplacer une limite interne : la subdivision absorbe la zone dessinée',
    draw: { type: 'polygon' },
    instruction: 'Dessinez la zone que {name} doit absorber.',
  },
  'unit-detach': { id: 'unit-detach', label: 'Indépendance', icon: 'flag', title: 'La subdivision devient un territoire indépendant' },
  'unit-attach': { id: 'unit-attach', label: 'Rattacher', icon: 'link', title: 'Rattacher la subdivision à un autre territoire' },
  'unit-regions': { id: 'unit-regions', label: 'Régions', icon: 'grid', title: 'Regrouper les subdivisions du pays par région' },

  lake: {
    id: 'lake',
    label: 'Lac',
    icon: 'drop',
    title: 'Créer un lac',
    draw: { type: 'polygon' },
    instruction: 'Dessinez le contour du lac.',
  },
  river: {
    id: 'river',
    label: 'Rivière',
    icon: 'river',
    title: 'Tracer un cours d’eau (aimanté aux lacs et rivières)',
    draw: { type: 'line', snap: 'water' },
    instruction: 'Tracez le cours d’eau de la source à l’embouchure. Les points s’aimantent aux lacs et rivières proches.',
  },
  canal: {
    id: 'canal',
    label: 'Canal',
    icon: 'canal',
    title: 'Creuser un canal entre deux étendues d’eau',
    draw: { type: 'line', snap: 'water' },
    instruction: 'Tracez le canal. Ses extrémités s’aimantent aux lacs et rivières proches.',
  },
  'lake-add': {
    id: 'lake-add',
    label: 'Agrandir',
    icon: 'plus',
    title: 'Agrandir le lac sélectionné',
    draw: { type: 'polygon' },
    instruction: 'Dessinez la zone à ajouter à {name}.',
  },
  'lake-remove': {
    id: 'lake-remove',
    label: 'Assécher',
    icon: 'zone',
    title: 'Assécher une partie du lac sélectionné',
    draw: { type: 'polygon' },
    instruction: 'Dessinez la partie de {name} à assécher.',
  },
  'lake-merge': { id: 'lake-merge', label: 'Relier', icon: 'merge', title: 'Fusionner ou relier les lacs sélectionnés (F)' },
  delete: { id: 'delete', label: 'Supprimer', icon: 'trash', title: 'Supprimer les éléments d’eau sélectionnés (Suppr)' },
}

export const LEVEL_TOOLS: Record<Layer, ToolId[]> = {
  territory: ['merge', 'split', 'zone', 'island', 'strait', 'vertex', 'dissolve'],
  unit: ['unit-merge', 'unit-split', 'unit-zone', 'unit-detach', 'unit-attach', 'unit-regions', 'vertex', 'dissolve'],
  water: ['lake', 'river', 'canal', 'lake-add', 'lake-remove', 'lake-merge', 'vertex', 'delete'],
}

export const LEVELS: { id: Layer; label: string; icon: IconName }[] = [
  { id: 'territory', label: 'Pays', icon: 'globe' },
  { id: 'unit', label: 'Subdivisions', icon: 'grid' },
  { id: 'water', label: 'Eau', icon: 'drop' },
]

const one = <T,>(xs: T[], what: string) => (xs.length === 1 ? null : `Sélectionnez ${what}.`)

/** Raison pour laquelle l'outil est indisponible, ou null s'il peut être utilisé. */
export function toolBlocker(id: ToolId, s: Sel, base: BaseData): string | null {
  const lakes = s.water.filter((w) => w.kind === 'lake')
  switch (id) {
    case 'merge':
      return s.territories.length >= 2 ? null : 'Sélectionnez au moins deux territoires (Maj + clic).'
    case 'split':
      return one(s.territories, 'un territoire')
    case 'zone':
    case 'island':
    case 'strait':
    case 'lake':
    case 'river':
    case 'canal':
      return null
    case 'vertex':
      if (s.layer === 'water') return lakes.length === 1 && s.water.length === 1 ? null : 'Sélectionnez un lac.'
      return s.layer === 'unit' ? one(s.units, 'une subdivision') : one(s.territories, 'un territoire')
    case 'dissolve': {
      const item = s.layer === 'unit' ? s.units[0] : s.territories[0]
      const n = s.layer === 'unit' ? s.units.length : s.territories.length
      if (n !== 1) return s.layer === 'unit' ? 'Sélectionnez une subdivision fusionnée.' : 'Sélectionnez un territoire fusionné.'
      return item.custom?.members.length ? null : 'Seul un élément issu d’une fusion peut être dissocié.'
    }
    case 'unit-merge':
      return s.units.length >= 2 ? null : 'Sélectionnez au moins deux subdivisions (Maj + clic).'
    case 'unit-split':
    case 'unit-zone':
    case 'unit-detach':
    case 'unit-attach':
      return one(s.units, 'une subdivision')
    case 'unit-regions': {
      if (s.units.length !== 1) return 'Sélectionnez une subdivision du pays à regrouper.'
      return base.adm1Index[s.units[0].country]?.regions ? null : 'Ce pays n’a pas de niveau régional dans les données.'
    }
    case 'lake-add':
    case 'lake-remove':
      return lakes.length === 1 && s.water.length === 1 ? null : 'Sélectionnez un lac.'
    case 'lake-merge':
      return lakes.length >= 2 && lakes.length === s.water.length ? null : 'Sélectionnez au moins deux lacs (Maj + clic).'
    case 'delete':
      return s.water.length ? null : 'Sélectionnez un lac, une rivière ou un canal.'
  }
}
