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
