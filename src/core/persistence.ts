import type { EditState } from './types'

/**
 * Sauvegarde locale dans IndexedDB (pas de limite de 5 Mo comme localStorage :
 * les géométries créées peuvent être volumineuses).
 */
export interface ProjectDoc {
  format: 'geoforge-project'
  schema: 1 | 2
  name: string
  dataset: string
  datasetVersion: string
  palette: string
  edits: EditState
  savedAt: string
}

const DB_NAME = 'geoforge'
const STORE = 'projects'
const CURRENT_KEY = 'current'

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB indisponible dans ce navigateur.'))
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error("Impossible d'ouvrir la base locale."))
  })
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await openDb()
  try {
    return await new Promise<T>((resolve, reject) => {
      const t = db.transaction(STORE, mode)
      const req = fn(t.objectStore(STORE))
      t.oncomplete = () => resolve(req.result as T)
      t.onerror = () => reject(t.error ?? new Error('Erreur de la base locale.'))
      t.onabort = () => reject(t.error ?? new Error('Opération annulée (espace disque insuffisant ?).'))
    })
  } finally {
    db.close()
  }
}

export function saveProject(doc: ProjectDoc): Promise<void> {
  return tx('readwrite', (s) => s.put(doc, CURRENT_KEY))
}

export async function loadProject(): Promise<ProjectDoc | undefined> {
  const doc = await tx<ProjectDoc | undefined>('readonly', (s) => s.get(CURRENT_KEY))
  return doc ?? undefined
}

/** Lecture et contrôle d'un fichier projet importé. */
export function parseProjectFile(text: string): ProjectDoc {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new Error("Ce fichier n'est pas un JSON valide.")
  }
  const d = raw as Partial<ProjectDoc>
  if (d?.format !== 'geoforge-project') throw new Error("Ce fichier n'est pas un projet GeoForge.")
  if (d.schema !== 1 && d.schema !== 2) throw new Error(`Version de projet non prise en charge : ${String(d.schema)}`)
  if (!d.edits) throw new Error('Projet vide ou corrompu.')
  return d as ProjectDoc
}

export function downloadJson(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
