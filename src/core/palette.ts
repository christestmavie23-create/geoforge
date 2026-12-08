/**
 * Palettes des territoires d'origine. Natural Earth fournit pour chaque pays un indice
 * MAPCOLOR9 (1 à 9) choisi pour que deux voisins n'aient jamais la même couleur :
 * chaque palette associe donc 9 teintes à ces indices.
 */
export interface Palette {
  id: string
  label: string
  colors: string[]
}

export const PALETTES: Palette[] = [
  {
    id: 'aurora',
    label: 'Aurore',
    colors: ['#8b7cf6', '#38bdf8', '#f8717f', '#fbbf24', '#4ade80', '#f472b6', '#2dd4bf', '#fb923c', '#a3e635'],
  },
  {
    id: 'pastel',
    label: 'Pastel',
    colors: ['#b8a9ff', '#9ad8ff', '#ffb3ba', '#ffe39a', '#a8f0c6', '#ffc1e3', '#99eadf', '#ffc79a', '#d4f59a'],
  },
  {
    id: 'atlas',
    label: 'Atlas',
    colors: ['#c9a66b', '#8fae7a', '#d38b6c', '#e2c87a', '#7fa3a1', '#b58aa5', '#a7b46a', '#d9a35b', '#9a9fc4'],
  },
  {
    id: 'neon',
    label: 'Néon',
    colors: ['#7c3aed', '#06b6d4', '#ef4444', '#eab308', '#22c55e', '#ec4899', '#14b8a6', '#f97316', '#84cc16'],
  },
]

export const DEFAULT_PALETTE = PALETTES[0].id

export function paletteColor(paletteId: string, index: number): string {
  const p = PALETTES.find((x) => x.id === paletteId) ?? PALETTES[0]
  const i = Number.isFinite(index) && index >= 1 ? (index - 1) % p.colors.length : 0
  return p.colors[i]
}

/** Teintes proposées dans le sélecteur de couleur. */
export const SWATCHES = [
  '#8b7cf6', '#6366f1', '#38bdf8', '#22d3ee', '#2dd4bf', '#4ade80', '#a3e635', '#fbbf24',
  '#fb923c', '#f8717f', '#ef4444', '#f472b6', '#e879f9', '#c9a66b', '#94a3b8', '#f1f5f9',
]

export function isHexColor(s: string): boolean {
  return /^#[0-9a-f]{6}$/i.test(s)
}
