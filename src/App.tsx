import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Position } from 'geojson'
import type { AreaGeometry, BaseData, BaseUnitInfo, Layer, LinearGeometry, Territory, Unit, Water } from './core/types'
import { loadBaseData } from './core/loadBase'
import { useProject } from './core/useProject'
import { dissolve, resetAll, resetStyle, restyle } from './core/edits'
import { lineBBox, type ZoneContext } from './core/reshape'
import { dissolveUnit, groupRegions, renameUnit } from './core/unitOps'
import { editLakeVertex, planVertexEdit, type VertexAction } from './core/vertexOps'
import { deleteWater, renameWater, replaceWater } from './core/waterOps'
import { buildUnits, territoryAt } from './core/world'
import { downloadJson, parseProjectFile } from './core/persistence'
import { bboxOverlap, cachedBBox, rawBBox, ringToPolygon, type BBox } from './geo/clip'
import { bboxOf, labelPoint } from './geo/measure'
import { MapView, type Hit, type MapHandle } from './map/MapView'
import type { DrawSpec } from './map/draw'
import type { LayerGroup } from './map/style'
import { TopBar } from './ui/TopBar'
import { SearchBox, type SearchHit } from './ui/SearchBox'
import { Toolbox } from './ui/Toolbox'
import { Inspector } from './ui/Inspector'
import { OpDialog, type Commit, type Draft, type PreviewItem } from './ui/OpDialog'
import { Banner } from './ui/Banner'
import { Icon } from './ui/Icon'
import { LEVELS, TOOLS, toolBlocker, type Sel, type ToolId } from './ui/tools'

type Toast = { id: number; kind: 'info' | 'success' | 'error'; text: string }

type Mode =
  | { kind: 'idle' }
  | { kind: 'draw'; tool: ToolId; spec: DrawSpec; text: string; points: number; target?: Territory | Unit | Water }
  | { kind: 'vertex'; info?: { vertices: number; truncated: boolean } }
  | { kind: 'pick'; unit: Unit }

interface Selection {
  layer: Layer
  ids: string[]
}

/** Zoom à partir duquel les subdivisions visibles sont chargées automatiquement. */
const UNIT_ZOOM = 2.8
const MAX_AUTO_COUNTRIES = 40
const IDLE: Mode = { kind: 'idle' }

export default function App() {
  const [base, setBase] = useState<BaseData | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  useEffect(() => {
    loadBaseData().then(setBase, (e: Error) => setLoadError(e.message))
  }, [])

  const project = useProject(base)
  const { world, units, water, apply } = project
  const projectRef = useRef(project)
  projectRef.current = project

  const tMap = useMemo(() => new Map(world.map((t) => [t.id, t])), [world])
  const uMap = useMemo(() => new Map(units.map((u) => [u.id, u])), [units])
  const wMap = useMemo(() => new Map(water.map((w) => [w.id, w])), [water])

  const [level, setLevelState] = useState<Layer>('territory')
  const [selection, setSelection] = useState<Selection>({ layer: 'territory', ids: [] })
  const [layers, setLayers] = useState<Record<LayerGroup, boolean>>({
    territories: true,
    labels: true,
    units: false,
    cities: true,
    hydro: true,
    graticule: true,
  })
  const [projection, setProjection] = useState<'globe' | 'mercator'>('globe')
  const [hover, setHover] = useState<Hit | null>(null)
  const [mode, setMode] = useState<Mode>(IDLE)
  const modeRef = useRef(mode)
  modeRef.current = mode
  const [freehand, setFreehand] = useState(false)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [preview, setPreview] = useState<PreviewItem[]>([])
  const [loading, setLoading] = useState(0)
  const [toasts, setToasts] = useState<Toast[]>([])
  const [view, setView] = useState<{ bounds: BBox; zoom: number } | null>(null)
  const mapRef = useRef<MapHandle>(null)

  const toast = useCallback((kind: Toast['kind'], text: string) => {
    const id = Date.now() + Math.random()
    setToasts((t) => [...t.slice(-3), { id, kind, text }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 7000 : 4000)
  }, [])

  useEffect(() => {
    if (project.loadWarning) toast('error', project.loadWarning)
  }, [project.loadWarning, toast])
  useEffect(() => {
    if (project.saveError) toast('error', `Sauvegarde impossible : ${project.saveError}`)
  }, [project.saveError, toast])
  useEffect(() => {
    const codes = Object.keys(project.unitErrors)
    if (codes.length) toast('error', `Subdivisions indisponibles (${codes.join(', ')}) : ${Object.values(project.unitErrors)[0]}`)
  }, [project.unitErrors, toast])

  /* --- Sélection : suit l'identité des éléments à travers les modifications ---- */

  // Mémoire des successions : élément dérivé → élément d'origine (pour suivre aussi après annulation).
  const lineage = useRef(new Map<string, string>())
  useEffect(() => {
    for (const t of world) if (t.custom?.primary) lineage.current.set(t.id, t.custom.primary)
    for (const u of units) if (u.custom?.baseIds.length === 1 && u.custom.origin === 'reshape') lineage.current.set(u.id, u.custom.baseIds[0])
    for (const w of water) if (w.custom?.from) lineage.current.set(w.id, w.custom.from)
  }, [world, units, water])

  const resolved = useMemo((): Selection => {
    const exists = (id: string) => (selection.layer === 'territory' ? tMap.has(id) : selection.layer === 'unit' ? uMap.has(id) : wMap.has(id))
    const heir = (id: string): string | undefined => {
      if (selection.layer === 'territory') return world.find((t) => t.custom?.primary === id)?.id
      if (selection.layer === 'unit') return units.find((u) => u.custom?.origin === 'reshape' && u.custom.baseIds.length === 1 && u.custom.baseIds[0] === id)?.id
      return water.find((w) => w.custom?.from === id)?.id
    }
    const ids: string[] = []
    for (const id of selection.ids) {
      let next: string | undefined = exists(id) ? id : heir(id)
      if (!next) {
        const origin = lineage.current.get(id)
        if (origin) next = exists(origin) ? origin : heir(origin)
      }
      if (next && !ids.includes(next)) ids.push(next)
    }
    return ids.length === selection.ids.length && ids.every((x, i) => x === selection.ids[i]) ? selection : { layer: selection.layer, ids }
  }, [selection, tMap, uMap, wMap, world, units, water])
  useEffect(() => {
    if (resolved !== selection) setSelection(resolved)
  }, [resolved, selection])

  const sel: Sel = useMemo(
    () => ({
      layer: resolved.layer,
      territories: resolved.layer === 'territory' ? resolved.ids.map((id) => tMap.get(id)!).filter(Boolean) : [],
      units: resolved.layer === 'unit' ? resolved.ids.map((id) => uMap.get(id)!).filter(Boolean) : [],
      water: resolved.layer === 'water' ? resolved.ids.map((id) => wMap.get(id)!).filter(Boolean) : [],
    }),
    [resolved, tMap, uMap, wMap],
  )
  const clearSelection = useCallback(() => setSelection((s) => ({ layer: s.layer, ids: [] })), [])
  const blocker = useCallback((id: ToolId) => (base ? toolBlocker(id, sel, base) : 'Chargement…'), [sel, base])

  /* --- Subdivisions : chargement à la demande ----------------------------------- */

  const codesOf = useCallback((ts: Territory[]) => {
    const idx = base?.adm1Index ?? {}
    return [...new Set(ts.flatMap((t) => t.baseIds).filter((c) => idx[c]))]
  }, [base])

  const codesIn = useCallback(
    (b: BBox) => codesOf(projectRef.current.world.filter((t) => bboxOverlap(cachedBBox(t.geometry), b))),
    [codesOf],
  )

  const loadUnits = useCallback(async (codes: string[]) => {
    const p = projectRef.current
    const missing = codes.filter((c) => !p.unitStore.has(c))
    if (!missing.length) return p.unitStore
    setLoading((n) => n + 1)
    try {
      return await p.ensureUnits(missing)
    } finally {
      setLoading((n) => n - 1)
    }
  }, [])

  /** Contexte d'une opération sur les terres : subdivisions de la zone chargées au préalable. */
  const contextFor = useCallback(
    async (b: BBox): Promise<ZoneContext> => {
      const store = await loadUnits(codesIn(b))
      const p = projectRef.current
      return { edits: p.edits, world: p.world, units: buildUnits(store, p.edits), water: p.water }
    },
    [loadUnits, codesIn],
  )

  // Subdivisions visibles à l'écran, au niveau « Subdivisions » ou si la couche est affichée
  useEffect(() => {
    if (!view || (level !== 'unit' && !layers.units) || view.zoom < UNIT_ZOOM) return
    const [w, s, e, n] = view.bounds
    const box: BBox = e - w >= 360 || w < -180 || e > 180 ? [-180, s, 180, n] : [w, s, e, n]
    const cx = (box[0] + box[2]) / 2, cy = (box[1] + box[3]) / 2
    const visible = projectRef.current.world
      .filter((t) => bboxOverlap(cachedBBox(t.geometry), box))
      .map((t) => {
        const b = cachedBBox(t.geometry)
        return { t, d: Math.hypot((b[0] + b[2]) / 2 - cx, (b[1] + b[3]) / 2 - cy) }
      })
      .sort((a, b) => a.d - b.d)
      .map((x) => x.t)
    loadUnits(codesOf(visible).slice(0, MAX_AUTO_COUNTRIES))
  }, [view, level, layers.units, loadUnits, codesOf])

  const unitName = useMemo(() => {
    const m = new Map<string, BaseUnitInfo>()
    for (const cu of project.unitStore.values()) for (const u of cu.units) m.set(u.info.id, u.info)
    return (id: string) => m.get(id)?.name
  }, [project.unitStore])

  const unitStatus =
    loading > 0
      ? 'Chargement des subdivisions…'
      : !units.length && (!view || view.zoom < UNIT_ZOOM)
        ? 'Zoomez sur une région ou cliquez sur un pays pour afficher ses subdivisions.'
        : null

  /* --- Niveau, modes, opérations -------------------------------------------------- */

  const cancelAll = useCallback(() => {
    setMode(IDLE)
    setDraft(null)
    setPreview([])
  }, [])

  const setLevel = useCallback(
    (l: Layer) => {
      cancelAll()
      setLevelState(l)
      // En passant aux subdivisions, on charge celles des territoires sélectionnés.
      const s = projectRef.current
      if (l === 'unit' && selection.layer === 'territory' && selection.ids.length) {
        const ts = selection.ids.map((id) => s.world.find((t) => t.id === id)).filter((t): t is Territory => !!t)
        loadUnits(codesOf(ts))
      }
      setSelection({ layer: l, ids: [] })
    },
    [cancelAll, selection, loadUnits, codesOf],
  )

  /** Exécute une opération en affichant une erreur lisible si elle échoue. */
  const run = useCallback(
    async (fn: () => void | Promise<void>) => {
      try {
        await fn()
      } catch (e) {
        toast('error', (e as Error).message)
      }
    },
    [toast],
  )

  const focus = useCallback((g: AreaGeometry | LinearGeometry) => {
    const b = g.type === 'Polygon' || g.type === 'MultiPolygon' ? bboxOf(g) : lineBBox(g)
    mapRef.current?.fitBounds(b)
  }, [])

  const commit = useCallback(
    (c: Commit) => {
      apply(c.edits, c.label)
      if (c.select) {
        setSelection(c.select)
        if (c.select.layer !== level) setLevelState(c.select.layer)
      }
      setDraft(null)
      setPreview([])
      toast('success', c.message)
    },
    [apply, level, toast],
  )

  const startTool = useCallback(
    (id: ToolId) => {
      const blocked = blocker(id)
      if (blocked) return toast('info', blocked)
      cancelAll()
      const def = TOOLS[id]
      if (def.draw) {
        const target =
          id === 'split' ? sel.territories[0] : id === 'unit-split' || id === 'unit-zone' ? sel.units[0] : id === 'lake-add' || id === 'lake-remove' ? sel.water[0] : undefined
        setMode({ kind: 'draw', tool: id, spec: def.draw, text: (def.instruction ?? '').replace('{name}', target?.name ?? ''), points: 0, target })
        return
      }
      const p = projectRef.current
      run(async () => {
        switch (id) {
          case 'merge':
            return setDraft({ kind: 'merge', items: sel.territories })
          case 'unit-merge':
            return setDraft({ kind: 'unit-merge', items: sel.units })
          case 'lake-merge':
            return setDraft({ kind: 'lake-merge', items: sel.water })
          case 'vertex': {
            const g = sel.layer === 'territory' ? sel.territories[0].geometry : sel.layer === 'unit' ? sel.units[0].geometry : (sel.water[0].geometry as AreaGeometry)
            if (sel.layer !== 'water') await loadUnits(codesIn(cachedBBox(g)))
            return setMode({ kind: 'vertex' })
          }
          case 'dissolve': {
            if (sel.layer === 'unit') {
              const u = sel.units[0]
              const r = dissolveUnit(p.edits, u.id)
              apply(r.edits, `Dissociation : ${u.name}`)
              setSelection({ layer: 'unit', ids: r.restored })
              return toast('info', `« ${u.name} » a été dissocié en ${r.restored.length} subdivisions.`)
            }
            const t = sel.territories[0]
            const r = dissolve(p.edits, t.id)
            apply(r.edits, `Dissociation : ${t.name}`)
            setSelection({ layer: 'territory', ids: r.restored })
            return toast('info', `« ${t.name} » a été dissocié en ${r.restored.length} territoires.`)
          }
          case 'unit-detach': {
            const u = sel.units[0]
            const ctx = await contextFor(cachedBBox(u.geometry))
            return setDraft({ kind: 'unit-detach', target: u, owner: territoryAt(ctx.world, labelPoint(u.geometry)), ctx })
          }
          case 'unit-attach':
            return setMode({ kind: 'pick', unit: sel.units[0] })
          case 'unit-regions': {
            const u = sel.units[0]
            const store = await loadUnits([u.country])
            const now = projectRef.current
            const r = groupRegions(now.edits, store, buildUnits(store, now.edits), u.country, (x) => territoryAt(now.world, labelPoint(x.geometry))?.id)
            const country = base?.territories.get(u.country)?.info.name ?? u.country
            apply(r.edits, `Régions : ${country}`)
            clearSelection()
            return toast(
              'success',
              `${r.grouped} régions formées pour ${country}.${r.skipped.length ? ` Non regroupées (subdivisions modifiées ou partagées) : ${r.skipped.join(', ')}.` : ''}`,
            )
          }
          case 'delete': {
            let e = p.edits
            for (const w of sel.water) e = deleteWater(e, w)
            apply(e, sel.water.length === 1 ? `Suppression : ${sel.water[0].name}` : `Suppression de ${sel.water.length} éléments d’eau`)
            clearSelection()
            return toast('info', 'Supprimé. Ctrl+Z pour annuler.')
          }
        }
      })
    },
    [blocker, toast, cancelAll, sel, run, loadUnits, codesIn, apply, contextFor, base, clearSelection],
  )

  const onDrawComplete = useCallback(
    (coords: Position[]) => {
      const m = modeRef.current
      if (m.kind !== 'draw') return
      setMode(IDLE)
      run(async () => {
        switch (m.tool) {
          case 'split': {
            const t = m.target as Territory
            return setDraft({ kind: 'split', target: t, line: coords, ctx: await contextFor(cachedBBox(t.geometry)) })
          }
          case 'zone':
          case 'island': {
            const zone = ringToPolygon(coords)
            const ctx = await contextFor(rawBBox(zone))
            return setDraft({ kind: 'zone', zone, ctx, mode: m.tool === 'island' ? 'new-land' : 'new-territory', target: sel.territories[0] })
          }
          case 'strait': {
            const [x0, y0, x1, y1] = lineBBox({ type: 'LineString', coordinates: coords })
            const ctx = await contextFor([x0 - 2, y0 - 2, x1 + 2, y1 + 2])
            return setDraft({ kind: 'strait', line: coords, ctx })
          }
          case 'unit-split':
            return setDraft({ kind: 'unit-split', target: m.target as Unit, line: coords })
          case 'unit-zone': {
            const zone = ringToPolygon(coords)
            const store = await loadUnits(codesIn(rawBBox(zone)))
            const now = projectRef.current
            return setDraft({ kind: 'unit-zone', target: m.target as Unit, zone, units: buildUnits(store, now.edits) })
          }
          case 'lake':
            return setDraft({ kind: 'lake', zone: ringToPolygon(coords) })
          case 'river':
          case 'canal':
            return setDraft({ kind: 'line', water: m.tool, line: coords })
          case 'lake-add':
          case 'lake-remove':
            return setDraft({ kind: 'lake-reshape', target: m.target as Water, zone: ringToPolygon(coords), mode: m.tool === 'lake-add' ? 'add' : 'remove' })
        }
      })
    },
    [run, contextFor, sel, loadUnits, codesIn],
  )

  const onVertexAction = useCallback(
    (a: VertexAction) => {
      run(() => {
        const p = projectRef.current
        if (sel.layer === 'water') {
          const w = sel.water[0]
          const r = replaceWater(p.edits, w, editLakeVertex(w.geometry as AreaGeometry, a))
          apply(r.edits, `Contour : ${w.name}`)
          if (r.id && r.id !== w.id) setSelection({ layer: 'water', ids: [r.id] })
          return
        }
        const item = sel.layer === 'unit' ? sel.units[0] : sel.territories[0]
        const plan = planVertexEdit({ edits: p.edits, world: p.world, units: p.units, water: p.water }, a)
        apply(plan.edits, `Contour : ${item?.name ?? 'sommet'}${plan.affected.length > 1 ? ` (+${plan.affected.length - 1} voisin${plan.affected.length > 2 ? 's' : ''})` : ''}`)
      })
    },
    [run, sel, apply],
  )

  const vertexTarget: AreaGeometry | null =
    mode.kind !== 'vertex'
      ? null
      : sel.layer === 'territory'
        ? (sel.territories[0]?.geometry ?? null)
        : sel.layer === 'unit'
          ? (sel.units[0]?.geometry ?? null)
          : sel.water[0]?.kind === 'lake'
            ? (sel.water[0].geometry as AreaGeometry)
            : null
  // Sortie du mode sommets si la sélection disparaît
  useEffect(() => {
    if (mode.kind === 'vertex' && !vertexTarget) setMode(IDLE)
  }, [mode.kind, vertexTarget])

  const onPick = useCallback(
    (hit: Hit | null, additive: boolean, lngLat: [number, number]) => {
      if (draft) return
      const m = modeRef.current
      if (m.kind === 'pick') {
        const to = hit ? tMap.get(hit.id) : undefined
        if (!to) return toast('info', 'Cliquez sur un territoire.')
        const owner = territoryAt(world, labelPoint(m.unit.geometry))
        if (owner?.id === to.id) return toast('info', `${m.unit.name} appartient déjà à ${to.name}.`)
        setMode(IDLE)
        run(async () => {
          const ctx = await contextFor(cachedBBox(m.unit.geometry))
          setDraft({ kind: 'unit-attach', target: m.unit, to, ctx })
        })
        return
      }
      if (!hit) {
        if (level === 'unit') {
          const t = territoryAt(world, lngLat)
          const codes = t ? codesOf([t]) : []
          if (codes.some((c) => !project.unitStore.has(c))) loadUnits(codes)
          else if (t && !codes.length) toast('info', `Pas de subdivisions disponibles pour ${t.name}.`)
        }
        if (!additive && m.kind !== 'vertex') clearSelection()
        return
      }
      setSelection((s) => {
        const ids = s.layer === hit.layer ? s.ids : []
        if (m.kind === 'vertex') return { layer: hit.layer, ids: [hit.id] }
        if (additive) return { layer: hit.layer, ids: ids.includes(hit.id) ? ids.filter((x) => x !== hit.id) : [...ids, hit.id] }
        return { layer: hit.layer, ids: ids.length === 1 && ids[0] === hit.id ? [] : [hit.id] }
      })
    },
    [draft, tMap, world, toast, run, contextFor, level, codesOf, project.unitStore, loadUnits, clearSelection],
  )

  const onSearch = useCallback(
    (h: SearchHit) => {
      if (h.kind === 'territory') {
        const t = tMap.get(h.id)
        if (!t) return
        focus(t.geometry)
        if (level === 'unit') loadUnits(codesOf([t]))
        else {
          if (level !== 'territory') setLevel('territory')
          setSelection({ layer: 'territory', ids: [t.id] })
        }
      } else mapRef.current?.flyTo(h.coordinates, h.capital ? 5.5 : 6.5)
    },
    [tMap, focus, level, loadUnits, codesOf, setLevel],
  )

  const rename = useCallback(
    (layer: Layer, id: string, name: string) =>
      run(() => {
        const e = projectRef.current.edits
        if (layer === 'territory') {
          const t = tMap.get(id)!
          apply(restyle(e, t, { name }), `Renommer : ${t.name} → ${name.trim()}`)
        } else if (layer === 'unit') {
          const u = uMap.get(id)!
          apply(renameUnit(e, u, name), `Renommer : ${u.name} → ${name.trim()}`)
        } else {
          const w = wMap.get(id)!
          apply(renameWater(e, w, name), `Renommer : ${w.name} → ${name.trim()}`)
        }
      }),
    [run, tMap, uMap, wMap, apply],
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
        cancelAll()
        clearSelection()
        toast('success', `Projet « ${doc.name} » importé. Ctrl+Z pour revenir en arrière.`)
      } catch (e) {
        toast('error', `Import impossible : ${(e as Error).message}`)
      }
    },
    [project, toast, cancelAll, clearSelection],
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
      const key = e.key.toLowerCase()
      if (mod && key === 's') {
        e.preventDefault()
        project.saveNow()
        return
      }
      if (typing) return
      if (draft) {
        if (e.key === 'Escape') cancelAll()
        return
      }
      const m = modeRef.current
      if (m.kind === 'draw') {
        if (e.key === 'Escape') setMode(IDLE)
        else if (e.key === 'Enter') {
          // Sans cela, l'appui se propage au dialogue qui s'ouvre aussitôt et le valide.
          e.preventDefault()
          mapRef.current?.finishDraw()
        }
        else if (e.key === 'Backspace' || (mod && key === 'z')) {
          e.preventDefault()
          mapRef.current?.undoDrawPoint()
        }
        return
      }
      if (mod && key === 'z') {
        e.preventDefault()
        if (e.shiftKey) project.redo()
        else project.undo()
      } else if (mod && key === 'y') {
        e.preventDefault()
        project.redo()
      } else if (e.key === 'Escape') {
        if (m.kind !== 'idle') setMode(IDLE)
        else clearSelection()
      } else if (mod) return
      else if (key === 'f') {
        e.preventDefault() // sinon la lettre est saisie dans le champ du nom
        startTool(level === 'territory' ? 'merge' : level === 'unit' ? 'unit-merge' : 'lake-merge')
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && level === 'water' && sel.water.length) {
        e.preventDefault()
        startTool('delete')
      } else if (key === '1' || key === '2' || key === '3') setLevel(LEVELS[Number(key) - 1].id)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [project, draft, cancelAll, clearSelection, startTool, level, sel, setLevel])

  const stats = useMemo(
    () => ({
      territories: world.length,
      created: project.edits.customOrder.length,
      units: project.edits.units.order.length,
      water: project.edits.water.order.length,
    }),
    [world, project.edits],
  )

  const onDrawChange = useCallback((n: number) => setMode((m) => (m.kind === 'draw' && m.points !== n ? { ...m, points: n } : m)), [])
  const onVertexInfo = useCallback(
    (info: { vertices: number; truncated: boolean }) =>
      setMode((m) => (m.kind === 'vertex' && (m.info?.vertices !== info.vertices || m.info?.truncated !== info.truncated) ? { ...m, info } : m)),
    [],
  )
  const onViewChange = useCallback((bounds: BBox, zoom: number) => setView({ bounds, zoom }), [])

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
  const hoverItem = hover && !draft && mode.kind !== 'draw' ? (hover.layer === 'territory' ? tMap.get(hover.id) : hover.layer === 'unit' ? uMap.get(hover.id) : wMap.get(hover.id)) : undefined
  const hoverColor = hoverItem && 'color' in hoverItem ? hoverItem.color : hover?.layer === 'unit' ? '#22d3ee' : '#38bdf8'
  const activeTool = mode.kind === 'draw' ? mode.tool : mode.kind === 'vertex' ? 'vertex' : mode.kind === 'pick' ? 'unit-attach' : null
  const selCount = sel.territories.length + sel.units.length + sel.water.length
  const hint =
    level === 'territory'
      ? selCount === 0
        ? 'Cliquez un territoire, ou dessinez une zone, une île, un détroit.'
        : selCount === 1
          ? (
              <>
                Ajoutez des voisins avec <kbd>Maj</kbd> + clic pour fusionner.
              </>
            )
          : `${selCount} territoires prêts à fusionner.`
      : level === 'unit'
        ? (unitStatus ?? (selCount ? `${selCount} subdivision${selCount > 1 ? 's' : ''} sélectionnée${selCount > 1 ? 's' : ''}.` : 'Cliquez une subdivision.'))
        : selCount
          ? `${selCount} élément${selCount > 1 ? 's' : ''} sélectionné${selCount > 1 ? 's' : ''}.`
          : 'Cliquez un lac ou une rivière, ou créez-en un.'
  const minPoints = mode.kind === 'draw' ? (mode.spec.type === 'polygon' ? 3 : 2) : 0

  return (
    <div className={`app level-${level}`}>
      <MapView
        ref={mapRef}
        base={base}
        territories={world}
        units={units}
        water={water}
        level={level}
        selection={resolved}
        layers={layers}
        projection={projection}
        preview={preview}
        pickTerritory={mode.kind === 'pick'}
        draw={mode.kind === 'draw' ? { ...mode.spec, freehand } : null}
        vertexTarget={vertexTarget}
        onPick={onPick}
        onHover={setHover}
        onDrawComplete={onDrawComplete}
        onDrawChange={onDrawChange}
        onVertexAction={onVertexAction}
        onVertexInfo={onVertexInfo}
        onViewChange={onViewChange}
      />
      <TopBar
        name={project.name}
        onRename={project.setName}
        search={<SearchBox base={base} world={world} onPick={onSearch} />}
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
          const e = project.edits
          if (!e.customOrder.length && !Object.keys(e.overrides).length && !Object.keys(e.hidden).length && !e.units.order.length && !Object.keys(e.units.hidden).length && !Object.keys(e.units.overrides).length && !e.water.order.length && !Object.keys(e.water.hidden).length && !Object.keys(e.water.overrides).length) {
            toast('info', 'La carte est déjà dans son état d’origine.')
            return
          }
          cancelAll()
          project.apply(resetAll(), "Retour à la carte d'origine")
          clearSelection()
          toast('info', "Carte d'origine rétablie. Ctrl+Z pour annuler.")
        }}
      />
      <Toolbox
        level={level}
        onLevel={setLevel}
        blocker={blocker}
        activeTool={activeTool}
        onTool={startTool}
        hint={hint}
        layers={layers}
        projection={projection}
        palette={project.palette}
        history={h}
        stats={stats}
        onToggleLayer={(l) => setLayers((s) => ({ ...s, [l]: !s[l] }))}
        onProjection={setProjection}
        onPalette={project.setPalette}
      />
      {!draft && (
      <Inspector
        base={base}
        world={world}
        layer={resolved.layer}
        territories={sel.territories}
        units={sel.units}
        water={sel.water}
        unitName={unitName}
        unitStatus={unitStatus}
        blocker={blocker}
        onTool={startTool}
        onRename={rename}
        onRecolor={(t, color) => run(() => apply(restyle(project.edits, t, { color }), `Couleur : ${t.name}`))}
        onResetStyle={(t) => apply(resetStyle(project.edits, t.id), `Rétablir : ${t.base?.name ?? t.name}`)}
        onFocus={focus}
        onDeselect={(id) => setSelection((s) => ({ layer: s.layer, ids: s.ids.filter((x) => x !== id) }))}
        onClear={clearSelection}
      />
      )}

      {mode.kind === 'draw' && (
        <Banner icon={TOOLS[mode.tool].icon} title={TOOLS[mode.tool].title} text={mode.text}>
          <button className="btn ghost small" onClick={() => mapRef.current?.undoDrawPoint()} disabled={!mode.points} title="Retirer le dernier point (Retour arrière)">
            <Icon name="undo" size={15} /> Point
          </button>
          <button className={`btn ghost small ${freehand ? 'on' : ''}`} onClick={() => setFreehand((f) => !f)} title="Dessiner à main levée en maintenant le bouton de la souris">
            <Icon name="hand" size={15} /> Main levée
          </button>
          <button className="btn ghost small" onClick={() => setMode(IDLE)} title="Annuler (Échap)">
            Annuler
          </button>
          <button className="btn primary small" onClick={() => mapRef.current?.finishDraw()} disabled={mode.points < minPoints} title="Terminer (Entrée)">
            <Icon name="check" size={15} /> Terminer
          </button>
        </Banner>
      )}
      {mode.kind === 'vertex' && (
        <Banner
          icon="vertex"
          title={`Contours : ${(sel.layer === 'territory' ? sel.territories[0] : sel.layer === 'unit' ? sel.units[0] : sel.water[0])?.name ?? ''}`}
          text={
            mode.info?.truncated
              ? 'Trop de sommets à cette échelle : zoomez sur la partie à modifier.'
              : 'Glissez un sommet pour le déplacer, un point blanc pour en créer un ; clic droit pour en supprimer un. Les voisins suivent.'
          }
        >
          <button className="btn primary small" onClick={() => setMode(IDLE)}>
            <Icon name="check" size={15} /> Terminer
          </button>
        </Banner>
      )}
      {mode.kind === 'pick' && (
        <Banner icon="link" title={`Rattacher ${mode.unit.name}`} text="Cliquez sur le territoire qui doit l’accueillir.">
          <button className="btn ghost small" onClick={() => setMode(IDLE)}>
            Annuler
          </button>
        </Banner>
      )}

      {hoverItem && (
        <div className="hover-chip">
          <span className="dot" style={{ background: hoverColor }} />
          {hoverItem.name}
        </div>
      )}
      {loading > 0 && (
        <div className="loading-chip">
          <div className="spinner small" /> Chargement des subdivisions…
        </div>
      )}
      {draft && <OpDialog key={draft.kind + rawBBoxOf(draft)} draft={draft} edits={project.edits} onPreview={setPreview} onCommit={commit} onCancel={cancelAll} />}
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

/** Clé stable d'un brouillon (pour réinitialiser le dialogue si l'opération change). */
function rawBBoxOf(d: Draft): string {
  if ('zone' in d) return rawBBox(d.zone).join()
  if ('line' in d) return d.line.length + ':' + d.line[0]?.join()
  if ('items' in d) return d.items.map((x) => x.id).join()
  return d.target.id
}
