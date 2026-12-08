import type { MultiPolygon, Polygon, Point, FeatureCollection, LineString, MultiLineString } from 'geojson'

export type AreaGeometry = Polygon | MultiPolygon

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

/** Données d'origine, chargées une fois et jamais modifiées. */
export interface BaseData {
  dataset: string
  version: string
  territories: Map<string, BaseTerritory>
  /** Ordre d'origine des territoires (stabilité d'affichage). */
  order: string[]
  cities: FeatureCollection<Point, CityProps>
  lakes: FeatureCollection<AreaGeometry, { name: string; rank: number }>
  rivers: FeatureCollection<LineString | MultiLineString, { name: string; rank: number }>
}

/* ------------------------------------------------------------------------ */
/* État des modifications : distinct des données d'origine.                  */
/* ------------------------------------------------------------------------ */

export interface StyleOverride {
  name?: string
  color?: string
}

/** Composant direct d'un territoire créé, conservé pour pouvoir le dissocier. */
export type Member = { type: 'base'; id: string } | { type: 'custom'; territory: CustomTerritory }

export interface CustomTerritory {
  id: string
  name: string
  color: string
  geometry: AreaGeometry
  createdAt: string
  /** Opération qui a produit ce territoire. */
  origin: 'merge'
  members: Member[]
  /** Identifiants des territoires d'origine qui le composent (aplatis). */
  baseIds: string[]
}

export interface EditState {
  /** Renommages / recolorations appliqués aux territoires d'origine. */
  overrides: Record<string, StyleOverride>
  /** Territoires d'origine absorbés dans un territoire créé (masqués). */
  absorbed: Record<string, string>
  /** Territoires créés par l'utilisateur. */
  custom: Record<string, CustomTerritory>
  /** Ordre de création des territoires créés. */
  customOrder: string[]
}

export const EMPTY_EDITS: EditState = { overrides: {}, absorbed: {}, custom: {}, customOrder: [] }

/** Territoire « effectif » tel qu'affiché : d'origine (éventuellement retouché) ou créé. */
export interface Territory {
  id: string
  name: string
  color: string
  geometry: AreaGeometry
  source: 'base' | 'custom'
  baseIds: string[]
  /** Pour un territoire d'origine : ses informations Natural Earth. */
  base?: BaseTerritoryInfo
  custom?: CustomTerritory
  modified: boolean
}
