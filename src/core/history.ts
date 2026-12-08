/**
 * Historique annuler / rétablir générique, sur états immuables.
 * Les états partagent leurs données (géométries comprises) : conserver 100 étapes
 * ne coûte presque rien en mémoire.
 */
export interface History<T> {
  past: { state: T; label: string }[]
  present: T
  /** Libellé de l'opération ayant produit `present`. */
  presentLabel: string
  future: { state: T; label: string }[]
}

export const HISTORY_LIMIT = 100

export function createHistory<T>(state: T, label = 'Carte initiale'): History<T> {
  return { past: [], present: state, presentLabel: label, future: [] }
}

export function commit<T>(h: History<T>, state: T, label: string): History<T> {
  if (state === h.present) return h
  const past = [...h.past, { state: h.present, label: h.presentLabel }]
  if (past.length > HISTORY_LIMIT) past.shift()
  return { past, present: state, presentLabel: label, future: [] }
}

export function undo<T>(h: History<T>): History<T> {
  const prev = h.past[h.past.length - 1]
  if (!prev) return h
  return {
    past: h.past.slice(0, -1),
    present: prev.state,
    presentLabel: prev.label,
    future: [{ state: h.present, label: h.presentLabel }, ...h.future],
  }
}

export function redo<T>(h: History<T>): History<T> {
  const next = h.future[0]
  if (!next) return h
  return {
    past: [...h.past, { state: h.present, label: h.presentLabel }],
    present: next.state,
    presentLabel: next.label,
    future: h.future.slice(1),
  }
}
