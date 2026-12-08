import type { MultiPolygon, Polygon, Point, FeatureCollection, LineString, MultiLineString } from 'geojson'

export type AreaGeometry = Polygon | MultiPolygon
export type LinearGeometry = LineString | MultiLineString

/** Propriétés d'un territoire de la carte d'origine (Natural Earth), en lecture seule. */
export interface BaseTerritoryInfo {
  id: string
  name: string
  name_en: string
  formal?: string
  iso_a2?: string
  iso_a3?: string
  kind: string
  sovereign: string
  sov_a3: string
  continent: string
  subregion: string
  pop?: number
  pop_year?: number
  gdp_md?: number
  color: number
  wikidata?: string
}

export interface BaseTerritory {
  info: BaseTerritoryInfo
  geometry: AreaGeometry
}

export interface CityProps {
  name: string
  country: string
  capital: 0 | 1
  pop?: number
  rank: number
}

export interface WaterProps {
  id: string
  name: string
  rank: number
}

/** Données d'origine, chargées une fois et jamais modifiées. */
export interface BaseData {
  dataset: string
  version: string
  territories: Map<string, BaseTerritory>
  /** Ordre d'origine des territoires (stabilité d'affichage). */
  order: string[]
  cities: FeatureCollection<Point, CityProps>
  lakes: FeatureCollection<AreaGeometry, WaterProps>
  rivers: FeatureCollection<LinearGeometry, WaterProps>
  /** Pays disposant d'un fichier de subdivisions : nombre d'unités et de régions. */
  adm1Index: Record<string, { units: number; regions: number }>
}

/* --- Subdivisions (chargées à la demande, par pays) ----------------------- */

export interface BaseUnitInfo {
  id: string
  name: string
  local?: string
  type?: string
  type_en?: string
  region?: string
  iso?: string
  wikidata?: string
}

export interface BaseUnit {
  info: BaseUnitInfo
  /** Pays d'origine (code ADM0_A3). */
  country: string
  geometry: AreaGeometry
}

export interface CountryUnits {
  country: string
  units: BaseUnit[]
  regions: { name: string; units: string[]; geometry: AreaGeometry }[]
}

/** Subdivisions disponibles en mémoire (immuable : un nouvel objet à chaque chargement). */
export type UnitStore = ReadonlyMap<string, CountryUnits>

/* ------------------------------------------------------------------------ */
/* État des modifications : distinct des données d'origine.                  */
/* ------------------------------------------------------------------------ */

export interface StyleOverride {
  name?: string
  color?: string
}

/** Composant direct d'un territoire fusionné, conservé pour pouvoir le dissocier. */
export type Member = { type: 'base'; id: string } | { type: 'custom'; territory: CustomTerritory }

export type TerritoryOrigin =
  | 'merge' // fusion de plusieurs territoires
  | 'split' // issu d'une coupe
  | 'zone' // créé à partir d'une zone dessinée sur des terres existantes
  | 'land' // terre nouvelle (île, polder…)
  | 'reshape' // frontières retouchées (zone, sommets, submersion)
  | 'unit' // subdivision devenue territoire

export interface CustomTerritory {
  id: string
  name: string
  color: string
  geometry: AreaGeometry
  createdAt: string
  origin: TerritoryOrigin
  /** Territoire d'origine dont il prolonge l'identité (ex. la France après une retouche). */
  primary?: string
  /** Composants directs, uniquement pour une fusion encore dissociable. */
  members: Member[]
  /**
   * Part (en superficie) de chaque territoire d'origine contenue dans celui-ci, de 0 à 1.
   * Sert à estimer la population au prorata de la surface.
   */
  shares: Record<string, number>
}

/** Modifications d'une couche secondaire (subdivisions, eau). */
export interface LayerEdits<T> {
  overrides: Record<string, { name?: string }>
  hidden: Record<string, true>
  custom: Record<string, T>
  order: string[]
}

export interface CustomUnit {
  id: string
  name: string
  geometry: AreaGeometry
  /** Pays d'origine principal (pour l'affichage). */
  country: string
  origin: 'merge' | 'split' | 'reshape' | 'region'
  type?: string
  /** Pour une fusion : unités d'origine ou créées, pour pouvoir dissocier. */
  members: ({ type: 'base'; id: string } | { type: 'custom'; unit: CustomUnit })[]
  /** Unités d'origine dont elle est issue. */
  baseIds: string[]
}

export type WaterKind = 'lake' | 'river' | 'canal'

export interface CustomWater {
  id: string
  name: string
  kind: WaterKind
  geometry: AreaGeometry | LinearGeometry
  origin: 'draw' | 'merge' | 'reshape'
  createdAt: string
  /** Entité d'origine qu'elle remplace (lac rogné, cours d'eau coupé…). */
  from?: string
}

export interface EditState {
  /** Renommages / recolorations appliqués aux territoires d'origine. */
  overrides: Record<string, StyleOverride>
  /** Territoires d'origine remplacés (fusionnés, découpés, retouchés…). */
  hidden: Record<string, true>
  /** Territoires créés ou dérivés. */
  custom: Record<string, CustomTerritory>
  /** Ordre de création des territoires créés. */
  customOrder: string[]
  units: LayerEdits<CustomUnit>
  water: LayerEdits<CustomWater>
}

export const emptyLayer = <T>(): LayerEdits<T> => ({ overrides: {}, hidden: {}, custom: {}, order: [] })

export const EMPTY_EDITS: EditState = {
  overrides: {},
  hidden: {},
  custom: {},
  customOrder: [],
  units: emptyLayer(),
  water: emptyLayer(),
}

/** Territoire « effectif » tel qu'affiché : d'origine (éventuellement retouché) ou créé. */
export interface Territory {
  id: string
  name: string
  color: string
  geometry: AreaGeometry
  source: 'base' | 'custom'
  /** Territoires d'origine qui le composent, même partiellement. */
  baseIds: string[]
  shares: Record<string, number>
  /** Informations Natural Earth du territoire d'origine (ou de celui qu'il prolonge). */
  base?: BaseTerritoryInfo
  custom?: CustomTerritory
  modified: boolean
}

export interface Unit {
  id: string
  name: string
  geometry: AreaGeometry
  source: 'base' | 'custom'
  country: string
  base?: BaseUnitInfo
  custom?: CustomUnit
  modified: boolean
}

export interface Water {
  id: string
  name: string
  kind: WaterKind
  geometry: AreaGeometry | LinearGeometry
  source: 'base' | 'custom'
  custom?: CustomWater
  modified: boolean
}

export type Layer = 'territory' | 'unit' | 'water'
