import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { BaseData, CountryUnits, EditState, Territory, Unit, UnitStore, Water } from './types'
import { EMPTY_EDITS } from './types'
import { commit, createHistory, redo as redoH, undo as undoH, type History } from './history'
import { buildUnits, buildWater, buildWorld } from './world'
import { fetchCountryUnits } from './adm1'
import { loadProject, saveProject, type ProjectDoc } from './persistence'
import { validateEdits } from './migrate'
import { DEFAULT_PALETTE, PALETTES } from './palette'

export type SaveStatus = 'loading' | 'saved' | 'pending' | 'saving' | 'error'

const AUTOSAVE_MS = 700

/**
 * État du projet : historique des modifications, nom, palette, sauvegarde automatique
 * dans IndexedDB. Toute la logique géographique reste dans core/edits et geo/.
 */
export function useProject(base: BaseData | null) {
  const [history, setHistory] = useState<History<EditState>>(() => createHistory(EMPTY_EDITS))
  const [name, setName] = useState('Mon monde')
  const [palette, setPalette] = useState(DEFAULT_PALETTE)
  const [status, setStatus] = useState<SaveStatus>('loading')
  const [saveError, setSaveError] = useState<string | null>(null)
  const [loadWarning, setLoadWarning] = useState<string | null>(null)
  const loaded = useRef(false)

  // Chargement du projet enregistré
  useEffect(() => {
    if (!base || loaded.current) return
    let cancelled = false
    loadProject()
      .then((doc) => {
        if (cancelled) return
        if (doc) {
          try {
            const edits = validateEdits(doc.edits, base)
            setHistory(createHistory(edits, 'Projet chargé'))
            if (doc.dataset !== base.dataset)
              setLoadWarning(
                'Ce projet a été créé avec une version antérieure des données : ses territoires créés peuvent mal se raccorder à leurs voisins.',
              )
            setName(doc.name || 'Mon monde')
            if (PALETTES.some((p) => p.id === doc.palette)) setPalette(doc.palette)
          } catch (e) {
            setLoadWarning(`Le projet enregistré n'a pas pu être relu : ${(e as Error).message}`)
          }
        }
      })
      .catch((e: Error) => setLoadWarning(`Sauvegarde locale indisponible : ${e.message}`))
      .finally(() => {
        if (cancelled) return
        loaded.current = true
        setStatus('saved')
      })
    return () => {
      cancelled = true
    }
  }, [base])

  const toDoc = useCallback(
    (): ProjectDoc => ({
      format: 'geoforge-project',
      schema: 2,
      name,
      dataset: base?.dataset ?? '',
      datasetVersion: base?.version ?? '',
      palette,
      edits: history.present,
      savedAt: new Date().toISOString(),
    }),
    [base, name, palette, history.present],
  )

  const saveNow = useCallback(async () => {
    if (!loaded.current) return
    setStatus('saving')
    try {
      await saveProject(toDoc())
      setStatus('saved')
      setSaveError(null)
    } catch (e) {
      setStatus('error')
      setSaveError((e as Error).message)
    }
  }, [toDoc])

  // Sauvegarde automatique (différée)
  const firstRun = useRef(true)
  useEffect(() => {
    if (!loaded.current) return
    if (firstRun.current) {
      firstRun.current = false
      return
    }
    setStatus('pending')
    const t = setTimeout(saveNow, AUTOSAVE_MS)
    return () => clearTimeout(t)
  }, [history.present, name, palette, saveNow])

  const world: Territory[] = useMemo(
    () => (base ? buildWorld(base, history.present, palette) : []),
    [base, history.present, palette],
  )

  // Subdivisions chargées à la demande (un fichier par pays)
  const [unitStore, setUnitStore] = useState<UnitStore>(() => new Map())
  const [unitErrors, setUnitErrors] = useState<Record<string, string>>({})
  const storeRef = useRef(unitStore)
  storeRef.current = unitStore
  const ensureUnits = useCallback(
    async (codes: string[]): Promise<UnitStore> => {
      const missing = [...new Set(codes)].filter((c) => base?.adm1Index[c] && !storeRef.current.has(c))
      if (!missing.length) return storeRef.current
      const loaded = await Promise.all(
        missing.map((c) =>
          fetchCountryUnits(c).catch((e: Error) => {
            setUnitErrors((x) => ({ ...x, [c]: e.message }))
            return null
          }),
        ),
      )
      const ok = loaded.filter((x): x is CountryUnits => !!x)
      if (!ok.length) return storeRef.current
      const next = new Map(storeRef.current)
      for (const cu of ok) next.set(cu.country, cu)
      storeRef.current = next
      setUnitStore(next)
      return next
    },
    [base],
  )
  const units: Unit[] = useMemo(() => buildUnits(unitStore, history.present), [unitStore, history.present])
  const water: Water[] = useMemo(() => (base ? buildWater(base, history.present) : []), [base, history.present])

  const apply = useCallback((next: EditState, label: string) => setHistory((h) => commit(h, next, label)), [])
  const undo = useCallback(() => setHistory(undoH), [])
  const redo = useCallback(() => setHistory(redoH), [])

  const replace = useCallback((doc: ProjectDoc) => {
    if (!base) return
    const edits = validateEdits(doc.edits, base)
    setHistory((h) => commit(h, edits, `Import « ${doc.name} »`))
    setName(doc.name || 'Projet importé')
    if (PALETTES.some((p) => p.id === doc.palette)) setPalette(doc.palette)
  }, [base])

  return {
    history,
    edits: history.present,
    world,
    units,
    water,
    unitStore,
    unitErrors,
    ensureUnits,
    name,
    setName,
    palette,
    setPalette,
    status,
    saveError,
    loadWarning,
    apply,
    undo,
    redo,
    saveNow,
    toDoc,
    replace,
  }
}
