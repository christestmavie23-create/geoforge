import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { BaseData, Territory } from './core/types'
import { loadBaseData } from './core/loadBase'
import { useProject } from './core/useProject'
import { dissolve, merge, previewMerge, resetAll, resetStyle, restyle, suggestMergeName } from './core/edits'
import { downloadJson, parseProjectFile } from './core/persistence'
import type { MergeReport } from './geo/merge'
import { areaKm2, bboxOf } from './geo/measure'
import { MapView, type MapHandle } from './map/MapView'
import type { LayerGroup } from './map/style'
import { TopBar } from './ui/TopBar'
import { SearchBox, type SearchHit } from './ui/SearchBox'
import { Toolbox } from './ui/Toolbox'
import { Inspector } from './ui/Inspector'
import { MergeDialog } from './ui/MergeDialog'
import { Icon } from './ui/Icon'
import { formatKm } from './ui/format'

type Toast = { id: number; kind: 'info' | 'success' | 'error'; text: string }

interface MergeDraft {
  territories: Territory[]
  report: MergeReport
  name: string
  color: string
}

export default function App() {
  const [base, setBase] = useState<BaseData | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  useEffect(() => {
    loadBaseData().then(setBase, (e: Error) => setLoadError(e.message))
  }, [])

  const project = useProject(base)
  const { world, apply } = project
  const byId = useMemo(() => new Map(world.map((t) => [t.id, t])), [world])

  const [selection, setSelection] = useState<string[]>([])
  const [layers, setLayers] = useState<Record<LayerGroup, boolean>>({
    territories: true,
    labels: true,
    cities: true,
    hydro: true,
    graticule: true,
  })
  const [projection, setProjection] = useState<'globe' | 'mercator'>('globe')
  const [hover, setHover] = useState<string | null>(null)
  const [draft, setDraft] = useState<MergeDraft | null>(null)
  const [toasts, setToasts] = useState<Toast[]>([])
  const mapRef = useRef<MapHandle>(null)

  const toast = useCallback((kind: Toast['kind'], text: string) => {
    const id = Date.now() + Math.random()
    setToasts((t) => [...t.slice(-3), { id, kind, text }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 7000 : 3500)
  }, [])

  useEffect(() => {
    if (project.loadWarning) toast('error', project.loadWarning)
  }, [project.loadWarning, toast])
  useEffect(() => {
    if (project.saveError) toast('error', `Sauvegarde impossible : ${project.saveError}`)
  }, [project.saveError, toast])

  // La sélection ne garde que des territoires existants (après annulation, fusion…)
  useEffect(() => {
    setSelection((s) => {
      const kept = s.filter((id) => byId.has(id))
      return kept.length === s.length ? s : kept
    })
  }, [byId])

  const selected = useMemo(() => selection.map((id) => byId.get(id)).filter((t): t is Territory => !!t), [selection, byId])

  /** Exécute une opération en affichant une erreur lisible si elle échoue. */
  const run = useCallback(
    (fn: () => void) => {
      try {
        fn()
      } catch (e) {
        toast('error', (e as Error).message)
      }
    },
    [toast],
  )

  const onSelect = useCallback(
    (id: string | null, additive: boolean) => {
      if (draft) return
      if (!id) {
        if (!additive) setSelection([])
        return
      }
      setSelection((s) => (additive ? (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]) : s.length === 1 && s[0] === id ? [] : [id]))
    },
    [draft],
  )

  const focus = useCallback((t: Territory) => mapRef.current?.fitBounds(bboxOf(t.geometry)), [])

  const startMerge = useCallback(() => {
    if (selected.length < 2) {
      toast('info', 'Sélectionnez au moins deux territoires avec Maj + clic.')
      return
    }
    run(() => {
      const report = previewMerge(selected)
      // Couleur proposée : celle du plus grand territoire
      const color = [...selected].sort((a, b) => areaKm2(b.geometry) - areaKm2(a.geometry))[0].color
      setDraft({ territories: selected, report, name: suggestMergeName(selected), color })
    })
  }, [selected, run, toast])

  const confirmMerge = useCallback(
    (name: string, color: string) => {
      if (!draft) return
      run(() => {
        const r = merge(project.edits, draft.territories, { name, color }, draft.report)
        apply(r.edits, `Fusion : ${r.territory.name}`)
        setSelection([r.territory.id])
        setDraft(null)
        toast(
          'success',
          draft.report.removedBorderKm >= 1
            ? `« ${r.territory.name} » est né : ${formatKm(draft.report.removedBorderKm)} de frontières effacées.`
            : `« ${r.territory.name} » est né (territoire discontinu).`,
        )
      })
    },
    [draft, project.edits, apply, run, toast],
  )

  const doDissolve = useCallback(
    (t?: Territory) => {
      const target = t ?? selected[0]
      if (!target) return
      run(() => {
        const r = dissolve(project.edits, target.id)
        apply(r.edits, `Dissociation : ${target.name}`)
        setSelection(r.restored)
        toast('info', `« ${target.name} » a été dissocié en ${r.restored.length} territoires.`)
      })
    },
    [selected, project.edits, apply, run, toast],
  )

  const onPick = useCallback(
    (h: SearchHit) => {
      if (h.kind === 'territory') {
        const t = byId.get(h.id)
        if (t) {
          setSelection([t.id])
          focus(t)
        }
      } else {
        mapRef.current?.flyTo(h.coordinates, h.capital ? 5.5 : 6.5)
      }
    },
    [byId, focus],
  )

  const exportProject = useCallback(() => {
    const doc = project.toDoc()
    const slug = doc.name.normalize('NFD').replace(/[^\w-]+/g, '-').replace(/-+/g, '-').toLowerCase() || 'projet'
    downloadJson(`geoforge-${slug}.json`, doc)
  }, [project])

  const importProject = useCallback(
    async (file: File) => {
      try {
        const doc = parseProjectFile(await file.text())
        project.replace(doc)
        setSelection([])
        toast('success', `Projet « ${doc.name} » importé. Ctrl+Z pour revenir en arrière.`)
      } catch (e) {
        toast('error', `Import impossible : ${(e as Error).message}`)
      }
    },
    [project, toast],
  )

  const exportImage = useCallback(() => {
    const url = mapRef.current?.snapshot()
    if (!url) return toast('error', "La carte n'est pas prête.")
    const a = document.createElement('a')
    a.href = url
    a.download = `geoforge-${Date.now()}.png`
    a.click()
  }, [toast])

  // Raccourcis clavier
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement)?.closest?.('input, textarea, select')
      const mod = e.ctrlKey || e.metaKey
      if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault()
        project.saveNow()
        return
      }
      if (typing || draft) return
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) project.redo()
        else project.undo()
      } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault()
        project.redo()
      } else if (e.key === 'Escape') setSelection([])
      else if (e.key.toLowerCase() === 'f' && !mod) {
        e.preventDefault() // sinon la lettre est saisie dans le champ du nom
        startMerge()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [project, draft, startMerge])

  const stats = useMemo(
    () => ({
      territories: world.length,
      created: project.edits.customOrder.length,
      restyled: Object.keys(project.edits.overrides).length,
    }),
    [world, project.edits],
  )

  if (loadError) {
    return (
      <div className="splash error">
        <Icon name="warning" size={32} />
        <h2>Impossible de charger les données géographiques</h2>
        <p>{loadError}</p>
        <button className="btn primary" onClick={() => location.reload()}>
          Réessayer
        </button>
      </div>
    )
  }
  if (!base) {
    return (
      <div className="splash">
        <div className="spinner" />
        <p>Préparation du monde…</p>
      </div>
    )
  }

  const h = project.history
  const hoverT = hover ? byId.get(hover) : undefined

  return (
    <div className="app">
      <MapView
        ref={mapRef}
        base={base}
        territories={world}
        selection={selection}
        layers={layers}
        projection={projection}
        preview={draft ? { geometry: draft.report.geometry, color: draft.color } : undefined}
        onSelect={onSelect}
        onHover={setHover}
      />
      <TopBar
        name={project.name}
        onRename={project.setName}
        search={<SearchBox base={base} world={world} onPick={onPick} />}
        canUndo={h.past.length > 0}
        canRedo={h.future.length > 0}
        undoLabel={h.past.length ? h.presentLabel : undefined}
        redoLabel={h.future[0]?.label}
        onUndo={project.undo}
        onRedo={project.redo}
        status={project.status}
        onSave={() => {
          project.saveNow().then(() => toast('success', 'Projet enregistré dans ce navigateur.'))
        }}
        onExport={exportProject}
        onImport={importProject}
        onExportImage={exportImage}
        onReset={() => {
          if (!project.edits.customOrder.length && !Object.keys(project.edits.overrides).length) {
            toast('info', 'La carte est déjà dans son état d’origine.')
            return
          }
          project.apply(resetAll(), "Retour à la carte d'origine")
          setSelection([])
          toast('info', "Carte d'origine rétablie. Ctrl+Z pour annuler.")
        }}
      />
      <Toolbox
        selected={selected}
        layers={layers}
        projection={projection}
        palette={project.palette}
        history={h}
        stats={stats}
        onMerge={startMerge}
        onDissolve={() => doDissolve()}
        onClear={() => setSelection([])}
        onToggleLayer={(l) => setLayers((s) => ({ ...s, [l]: !s[l] }))}
        onProjection={setProjection}
        onPalette={project.setPalette}
      />
      <Inspector
        base={base}
        selected={selected}
        onRename={(t, name) => run(() => apply(restyle(project.edits, t, { name }), `Renommer : ${t.name} → ${name.trim()}`))}
        onRecolor={(t, color) => run(() => apply(restyle(project.edits, t, { color }), `Couleur : ${t.name}`))}
        onResetStyle={(t) => apply(resetStyle(project.edits, t.id), `Rétablir : ${t.base?.name ?? t.name}`)}
        onDissolve={doDissolve}
        onFocus={focus}
        onDeselect={(id) => setSelection((s) => s.filter((x) => x !== id))}
        onMerge={startMerge}
        onClear={() => setSelection([])}
      />
      {hoverT && !draft && (
        <div className="hover-chip">
          <span className="dot" style={{ background: hoverT.color }} />
          {hoverT.name}
        </div>
      )}
      {draft && (
        <MergeDialog
          territories={draft.territories}
          report={draft.report}
          defaultName={draft.name}
          defaultColor={draft.color}
          onColorChange={(c) => setDraft((d) => (d ? { ...d, color: c } : d))}
          onConfirm={confirmMerge}
          onCancel={() => setDraft(null)}
        />
      )}
      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            <Icon name={t.kind === 'error' ? 'warning' : t.kind === 'success' ? 'check' : 'info'} size={16} />
            {t.text}
          </div>
        ))}
      </div>
    </div>
  )
}
