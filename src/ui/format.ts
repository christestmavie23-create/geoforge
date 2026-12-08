const intl = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 })
/** Espace insécable classique : l'espace fine (U+202F) d'Intl manque dans certaines polices. */
const fixSpaces = (s: string) => s.replace(/\u202f/g, '\u00a0')
const nf = { format: (n: number) => fixSpaces(intl.format(n)) }

export function formatArea(km2: number): string {
  if (km2 < 10) return `${fixSpaces(km2.toLocaleString('fr-FR', { maximumFractionDigits: 1 }))} km²`
  return `${nf.format(Math.round(km2))} km²`
}

export function formatPop(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} Md hab.`
  if (n >= 1e6) return `${(n / 1e6).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} M hab.`
  return `${nf.format(n)} hab.`
}

export function formatKm(km: number): string {
  return `${nf.format(Math.round(km))} km`
}

const CONTINENTS: Record<string, string> = {
  Africa: 'Afrique',
  Asia: 'Asie',
  Europe: 'Europe',
  'North America': 'Amérique du Nord',
  'South America': 'Amérique du Sud',
  Oceania: 'Océanie',
  Antarctica: 'Antarctique',
  'Seven seas (open ocean)': 'Océans',
}

export function continentFr(c: string): string {
  return CONTINENTS[c] ?? c
}

const KINDS: Record<string, string> = {
  'Sovereign country': 'État souverain',
  Country: 'Pays',
  Sovereignty: 'Souveraineté',
  Dependency: 'Territoire dépendant',
  Disputed: 'Territoire contesté',
  Indeterminate: 'Statut indéterminé',
}

export function kindFr(k: string): string {
  return KINDS[k] ?? k
}

/** Normalise pour la recherche : minuscules, sans accents. */
export function norm(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()
}

const UNIT_TYPES: Record<string, string> = {
  State: 'État',
  Province: 'Province',
  Region: 'Région',
  Department: 'Département',
  'Metropolitan department': 'Département',
  'Overseas department': 'Département d’outre-mer',
  County: 'Comté',
  District: 'District',
  Municipality: 'Municipalité',
  'Autonomous Community': 'Communauté autonome',
  'Autonomous City': 'Ville autonome',
  'Autonomous Region': 'Région autonome',
  'Autonomous Republic': 'République autonome',
  'Autonomous Province': 'Province autonome',
  Republic: 'République',
  Territory: 'Territoire',
  'Federal District': 'District fédéral',
  'Federal City': 'Ville fédérale',
  Canton: 'Canton',
  Governorate: 'Gouvernorat',
  Prefecture: 'Préfecture',
  Parish: 'Paroisse',
  Emirate: 'Émirat',
  Island: 'Île',
  Islands: 'Îles',
  Commune: 'Commune',
  Division: 'Division',
  Zone: 'Zone',
  Capital: 'Capitale',
  'Capital District': 'District de la capitale',
  'Capital City': 'Ville-capitale',
  'Unitary Authority': 'Autorité unitaire',
  'Administrative County': 'Comté administratif',
  'Metropolitan Borough': 'Borough métropolitain',
  'London Borough': 'Borough de Londres',
  Oblast: 'Oblast',
  Voivodeship: 'Voïvodie',
  Kingdom: 'Royaume',
  Principality: 'Principauté',
}

export function unitTypeFr(typeEn?: string, local?: string): string {
  if (!typeEn) return local ?? 'Subdivision'
  return UNIT_TYPES[typeEn] ?? typeEn
}

export function formatLength(km: number): string {
  return formatKm(km)
}
