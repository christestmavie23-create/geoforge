import { useDeferredValue, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Position } from 'geojson'
import type { AreaGeometry, EditState, Layer, LinearGeometry, Territory, Unit, Water } from '../core/types'
import { contrastingColor, finalizeTerritory, merge, previewMerge, suggestMergeName } from '../core/edits'
import { planSplit, planStrait, planZone, type Affected, type ZoneContext, type ZoneMode } from '../core/reshape'
import { mergeUnits, planAttachUnit, planDetachUnit, planSplitUnit, planUnitZone, previewMergeUnits, renameUnit } from '../core/unitOps'
import { createLake, createLine, mergeLakes, reshapeLake } from '../core/waterOps'
import { customToUnit } from '../core/world'
import { bboxOverlap, cachedBBox, rawBBox } from '../geo/clip'
import { cleanLine, lineLengthKm } from '../geo/lines'
import { areaKm2, labelPoint, partCount } from '../geo/measure'
import { pointInGeometry } from '../geo/vertices'
import { ColorPicker } from './ColorPicker'
import { Choice, Dialog } from './Dialog'
import { formatArea, formatKm } from './format'

/** Opération en attente de validation (après sélection ou tracé). */
export type Draft =
  | { kind: 'merge'; items: Territory[] }
  | { kind: 'split'; target: Territory; line: Position[]; ctx: ZoneContext }
  | { kind: 'zone'; zone: AreaGeometry; ctx: ZoneContext; mode: ZoneMode; target?: Territory }
  | { kind: 'strait'; line: Position[]; ctx: ZoneContext }
  | { kind: 'unit-merge'; items: Unit[] }
  | { kind: 'unit-split'; target: Unit; line: Position[] }
  | { kind: 'unit-zone'; target: Unit; zone: AreaGeometry; units: Unit[] }
  | { kind: 'unit-detach'; target: Unit; owner?: Territory; ctx: ZoneContext }
  | { kind: 'unit-attach'; target: Unit; to: Territory; ctx: ZoneContext }
  | { kind: 'lake'; zone: AreaGeometry }
  | { kind: 'line'; water: 'river' | 'canal'; line: Position[] }
  | { kind: 'lake-reshape'; target: Water; zone: AreaGeometry; mode: 'add' | 'remove' }
  | { kind: 'lake-merge'; items: Water[] }

export interface PreviewItem {
  geometry: AreaGeometry | LinearGeometry
  color?: string
  opacity?: number
}

export interface Commit {
  edits: EditState
  label: string
  select?: { layer: Layer; ids: string[] }
  message: string
}

interface Common {
  edits: EditState
  onPreview(p: PreviewItem[]): void
  onCommit(c: Commit): void
  onCancel(): void
}

const WATER = '#38bdf8'
const UNIT = '#22d3ee'

/* --- Petits utilitaires ---------------------------------------------------- */

/** Calcule un résultat ; une erreur géométrique devient un message lisible. */
function useResult<T>(fn: () => T, deps: unknown[]): { value: T | null; error: string | null } {
  return useMemo(() => {
    try {
      return { value: fn(), error: null }
    } catch (e) {
      return { value: null, error: (e as Error).message }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
}

function usePreview(onPreview: Common['onPreview'], items: PreviewItem[]) {
  useEffect(() => onPreview(items), [items, onPreview])
}

/** Validation protégée : une erreur inattendue reste affichée dans le dialogue. */
function useGuard(): [string | null, (fn: () => void) => void] {
  const [err, setErr] = useState<string | null>(null)
  return [
    err,
    (fn) => {
      try {
        fn()
      } catch (e) {
        setErr((e as Error).message)
      }
    },
  ]
}

function NameInput({ label, value, onChange, autoFocus = true }: { label: string; value: string; onChange(v: string): void; autoFocus?: boolean }) {
  return (
    <label className="field">
      <span>{label}</span>
      <input value={value} maxLength={80} onChange={(e) => onChange(e.target.value)} autoFocus={autoFocus} onFocus={(e) => e.target.select()} />
    </label>
  )
}

function ColorField({ value, onChange }: { value: string; onChange(c: string): void }) {
  return (
    <div className="field">
      <span>Couleur</span>
      <ColorPicker value={value} onChange={onChange} />
    </div>
  )
}

function AffectedList({ items, verb = 'cède' }: { items: Affected[]; verb?: string }): ReactNode {
  if (!items.length) return null
  const shown = [...items].sort((a, b) => b.takenKm2 - a.takenKm2).slice(0, 8)
  return (
    <div className="affected">
      {shown.map((a) => (
        <span key={a.id} className="chip" title={`${a.name} ${verb} ${formatArea(a.takenKm2)}`}>
          <i className="dot" style={{ background: a.color }} />
          {a.name}
          <small>{a.removed ? 'disparaît' : `−${formatArea(a.takenKm2)}`}</small>
        </span>
      ))}
      {items.length > shown.length && <span className="chip">+{items.length - shown.length}</span>}
    </div>
  )
}

const names = (xs: { name: string }[]) => xs.map((x) => x.name).join(' · ')
const largest = <T extends { geometry: AreaGeometry }>(xs: T[]) => [...xs].sort((a, b) => areaKm2(b.geometry) - areaKm2(a.geometry))[0]

/* --- Territoires ------------------------------------------------------------ */

function MergeTerritories({ d, ...p }: Common & { d: Extract<Draft, { kind: 'merge' }> }) {
  const r = useResult(() => previewMerge(d.items), [d])
  const [name, setName] = useState(() => suggestMergeName(d.items))
  const [color, setColor] = useState(() => largest(d.items).color)
  const [err, guard] = useGuard()
  usePreview(p.onPreview, useMemo(() => (r.value ? [{ geometry: r.value.geometry, color }] : []), [r.value, color]))
  const rep = r.value
  return (
    <Dialog
      icon="merge"
      title={`Fusionner ${d.items.length} territoires`}
      subtitle={names(d.items)}
      stats={
        rep
          ? [
              { value: formatArea(rep.areaKm2), label: 'superficie' },
              { value: formatKm(rep.removedBorderKm), label: 'de frontières supprimées' },
              { value: rep.parts, label: rep.parts > 1 ? 'parties (îles, exclaves)' : 'bloc d’un seul tenant' },
            ]
          : []
      }
      warnings={rep?.warnings}
      error={r.error ?? err}
      confirmLabel="Créer le territoire"
      canConfirm={!!rep && !!name.trim()}
      onCancel={p.onCancel}
      onConfirm={() =>
        guard(() => {
          const m = merge(p.edits, d.items, { name, color }, rep!)
          p.onCommit({
            edits: m.edits,
            label: `Fusion : ${m.territory.name}`,
            select: { layer: 'territory', ids: [m.territory.id] },
            message:
              rep!.removedBorderKm >= 1
                ? `« ${m.territory.name} » est né : ${formatKm(rep!.removedBorderKm)} de frontières effacées.`
                : `« ${m.territory.name} » est né (territoire discontinu).`,
          })
        })
      }
    >
      <NameInput label="Nom du nouveau territoire" value={name} onChange={setName} />
      <ColorField value={color} onChange={setColor} />
    </Dialog>
  )
}

function SplitTerritory({ d, ...p }: Common & { d: Extract<Draft, { kind: 'split' }> }) {
  const r = useResult(() => planSplit(d.ctx, d.target, d.line), [d])
  const created = r.value?.createdId ? r.value.edits.custom[r.value.createdId] : undefined
  const [name, setName] = useState(created?.name ?? 'Nouveau territoire')
  const [color, setColor] = useState(created?.color ?? contrastingColor([d.target.color]))
  const [err, guard] = useGuard()
  const plan = r.value
  usePreview(
    p.onPreview,
    useMemo(() => (plan ? [{ geometry: plan.preview[0], color: d.target.color, opacity: 0.45 }, { geometry: plan.preview[1], color }] : []), [plan, color, d.target.color]),
  )
  return (
    <Dialog
      icon="scissors"
      title={`Couper ${d.target.name}`}
      subtitle="La partie la plus grande garde le nom et l’identité du territoire."
      stats={
        plan
          ? [
              { value: formatArea(areaKm2(plan.preview[0])), label: `restent à ${d.target.name}` },
              { value: formatArea(plan.areaKm2), label: 'pour le nouveau territoire' },
            ]
          : []
      }
      warnings={plan?.warnings}
      error={r.error ?? err}
      confirmLabel="Couper"
      canConfirm={!!plan && !!name.trim()}
      onCancel={p.onCancel}
      onConfirm={() =>
        guard(() => {
          const edits = finalizeTerritory(plan!.edits, plan!.createdId!, name, color)
          p.onCommit({
            edits,
            label: `Partition : ${d.target.name} / ${name.trim()}`,
            select: { layer: 'territory', ids: [plan!.targetId, plan!.createdId].filter((x): x is string => !!x) },
            message: `${d.target.name} est coupé en deux : « ${name.trim()} » est né.`,
          })
        })
      }
    >
      <NameInput label="Nom de la nouvelle partie" value={name} onChange={setName} />
      <ColorField value={color} onChange={setColor} />
    </Dialog>
  )
}

const ZONE_MODES: { id: ZoneMode; label: string; hint: string; icon: 'flag' | 'link' | 'island' | 'wave' }[] = [
  { id: 'new-territory', label: 'Nouveau territoire', hint: 'Les terres de la zone font sécession', icon: 'flag' },
  { id: 'annex', label: 'Annexer', hint: 'Les terres rejoignent un territoire', icon: 'link' },
  { id: 'new-land', label: 'Nouvelle terre', hint: 'Toute la zone devient terre (île, polder)', icon: 'island' },
  { id: 'submerge', label: 'Submerger', hint: 'Les terres de la zone deviennent mer', icon: 'wave' },
]

function Zone({ d, ...p }: Common & { d: Extract<Draft, { kind: 'zone' }> }) {
  const [mode, setMode] = useState<ZoneMode>(d.mode)
  // Territoires candidats à l'annexion : ceux qui touchent la zone ou l'entourent.
  const candidates = useMemo(() => {
    const [x0, y0, x1, y1] = rawBBox(d.zone)
    const pad = Math.max(0.5, Math.max(x1 - x0, y1 - y0) * 0.5)
    const box: [number, number, number, number] = [x0 - pad, y0 - pad, x1 + pad, y1 + pad]
    return d.ctx.world.filter((t) => bboxOverlap(cachedBBox(t.geometry), box)).sort((a, b) => a.name.localeCompare(b.name, 'fr'))
  }, [d])
  const [targetId, setTargetId] = useState(() => {
    if (d.target && candidates.some((t) => t.id === d.target!.id)) return d.target.id
    const outside = candidates.filter((t) => !pointInGeometry(labelPoint(t.geometry), d.zone))
    return (largest(outside.length ? outside : candidates) ?? candidates[0])?.id ?? ''
  })
  const target = candidates.find((t) => t.id === targetId)
  const [includeSea, setIncludeSea] = useState(false)
  const r = useResult(() => planZone(d.ctx, d.zone, { mode, target, includeSea }), [d, mode, target, includeSea])
  const plan = r.value
  const defaultName = mode === 'new-land' ? 'Nouvelle terre' : 'Nouveau territoire'
  const [name, setName] = useState<string | null>(null)
  const [color, setColor] = useState(() => contrastingColor(candidates.map((t) => t.color)))
  const [err, guard] = useGuard()
  const creates = mode === 'new-territory' || mode === 'new-land'
  usePreview(
    p.onPreview,
    useMemo(() => {
      if (!plan) return [{ geometry: d.zone, color: '#ffffff', opacity: 0.12 }]
      if (mode === 'submerge') return [{ geometry: d.zone, color: WATER, opacity: 0.55 }]
      return plan.preview.map((g) => ({ geometry: g, color: mode === 'annex' ? target?.color : color }))
    }, [plan, mode, color, target, d.zone]),
  )

  const taken = plan?.affected.reduce((s, a) => s + a.takenKm2, 0) ?? 0
  const stats = !plan
    ? []
    : mode === 'submerge'
      ? [
          { value: formatArea(plan.areaKm2), label: 'de terres submergées' },
          { value: plan.affected.length, label: plan.affected.length > 1 ? 'territoires touchés' : 'territoire touché' },
        ]
      : mode === 'annex'
        ? [
            { value: `+${formatArea(plan.areaKm2)}`, label: `pour ${target?.name ?? '—'}` },
            { value: plan.affected.length, label: plan.affected.length > 1 ? 'territoires amputés' : 'territoire amputé' },
          ]
        : [
            { value: formatArea(plan.areaKm2), label: 'superficie' },
            { value: mode === 'new-land' ? formatArea(Math.max(0, plan.areaKm2 - taken)) : plan.affected.length, label: mode === 'new-land' ? 'gagnés sur la mer' : 'territoires amputés' },
            { value: partCount(plan.preview[0]), label: partCount(plan.preview[0]) > 1 ? 'parties' : 'bloc d’un seul tenant' },
          ]

  return (
    <Dialog
      icon={mode === 'submerge' ? 'wave' : mode === 'new-land' ? 'island' : 'zone'}
      title={mode === 'new-land' ? 'Nouvelle terre' : 'Zone dessinée'}
      subtitle={`Zone de ${formatArea(areaKm2(d.zone))}. Choisissez ce qu’elle devient :`}
      stats={stats}
      warnings={plan?.warnings}
      error={r.error ?? err}
      confirmLabel={mode === 'submerge' ? 'Submerger' : mode === 'annex' ? 'Annexer' : 'Créer'}
      canConfirm={!!plan && (!creates || !!(name ?? defaultName).trim())}
      onCancel={p.onCancel}
      onConfirm={() =>
        guard(() => {
          const pl = plan!
          if (creates) {
            const n = (name ?? defaultName).trim()
            p.onCommit({
              edits: finalizeTerritory(pl.edits, pl.createdId!, n, color),
              label: `${mode === 'new-land' ? 'Nouvelle terre' : 'Nouveau territoire'} : ${n}`,
              select: { layer: 'territory', ids: [pl.createdId!] },
              message: mode === 'new-land' ? `« ${n} » émerge des flots (${formatArea(pl.areaKm2)}).` : `« ${n} » est né (${formatArea(pl.areaKm2)}).`,
            })
          } else if (mode === 'annex') {
            p.onCommit({
              edits: pl.edits,
              label: `Annexion : ${target!.name} (+${formatArea(pl.areaKm2)})`,
              select: pl.targetId ? { layer: 'territory', ids: [pl.targetId] } : undefined,
              message: `${target!.name} gagne ${formatArea(pl.areaKm2)}.`,
            })
          } else {
            p.onCommit({
              edits: pl.edits,
              label: `Submersion (${formatArea(pl.areaKm2)})`,
              select: { layer: 'territory', ids: [] },
              message: `${formatArea(pl.areaKm2)} de terres ont été rendus à la mer.`,
            })
          }
        })
      }
    >
      <Choice<ZoneMode> value={mode} options={ZONE_MODES} onChange={setMode} />
      {mode === 'annex' && (
        <>
          <label className="field">
            <span>Territoire qui reçoit la zone</span>
            <select value={targetId} onChange={(e) => setTargetId(e.target.value)}>
              {candidates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          <label className="toggle inline">
            <input type="checkbox" checked={includeSea} onChange={(e) => setIncludeSea(e.target.checked)} />
            <span className="switch" />
            Gagner aussi la partie maritime de la zone
          </label>
        </>
      )}
      {creates && (
        <>
          <NameInput label="Nom" value={name ?? defaultName} onChange={setName} autoFocus={false} />
          <ColorField value={color} onChange={setColor} />
        </>
      )}
      {plan && mode !== 'new-land' && <AffectedList items={plan.affected} />}
    </Dialog>
  )
}

function Strait({ d, ...p }: Common & { d: Extract<Draft, { kind: 'strait' }> }) {
  const [width, setWidth] = useState(12)
  const w = useDeferredValue(width)
  const r = useResult(() => planStrait(d.ctx, d.line, w), [d, w])
  const [err, guard] = useGuard()
  const plan = r.value
  const length = useMemo(() => lineLengthKm(cleanLine(d.line)), [d])
  usePreview(p.onPreview, useMemo(() => (plan ? plan.preview.map((g) => ({ geometry: g, color: WATER, opacity: 0.7 })) : [{ geometry: { type: 'LineString', coordinates: d.line } as LinearGeometry }]), [plan, d.line]))
  return (
    <Dialog
      icon="wave"
      title="Percer un détroit"
      subtitle={`Tracé de ${formatKm(length)}. Les terres le long du tracé deviennent mer.`}
      stats={
        plan
          ? [
              { value: formatArea(plan.areaKm2), label: 'de terres submergées' },
              { value: plan.affected.length, label: plan.affected.length > 1 ? 'territoires traversés' : 'territoire traversé' },
            ]
          : []
      }
      warnings={plan?.warnings}
      error={r.error ?? err}
      confirmLabel="Percer"
      canConfirm={!!plan && w === width}
      onCancel={p.onCancel}
      onConfirm={() =>
        guard(() =>
          p.onCommit({
            edits: plan!.edits,
            label: `Détroit de ${formatKm(w)} de large`,
            message: `La mer s’engouffre : ${formatArea(plan!.areaKm2)} de terres submergées.`,
          }),
        )
      }
    >
      <label className="field">
        <span>
          Largeur : <b>{formatKm(width)}</b>
        </span>
        <input type="range" min={1} max={150} step={1} value={width} onChange={(e) => setWidth(Number(e.target.value))} />
      </label>
      {plan && <AffectedList items={plan.affected} />}
    </Dialog>
  )
}

/* --- Subdivisions ----------------------------------------------------------- */

const patchUnitName = (e: EditState, id: string, name: string) => (e.units.custom[id] ? renameUnit(e, customToUnit(e.units.custom[id]), name) : e)

function MergeUnits({ d, ...p }: Common & { d: Extract<Draft, { kind: 'unit-merge' }> }) {
  const r = useResult(() => previewMergeUnits(d.items), [d])
  const [name, setName] = useState(() => suggestMergeName(d.items))
  const [err, guard] = useGuard()
  usePreview(p.onPreview, useMemo(() => (r.value ? [{ geometry: r.value.geometry, color: UNIT, opacity: 0.5 }] : []), [r.value]))
  const rep = r.value
  return (
    <Dialog
      icon="merge"
      title={`Fusionner ${d.items.length} subdivisions`}
      subtitle={names(d.items)}
      stats={
        rep
          ? [
              { value: formatArea(rep.areaKm2), label: 'superficie' },
              { value: formatKm(rep.removedBorderKm), label: 'de limites supprimées' },
            ]
          : []
      }
      warnings={rep?.warnings}
      error={r.error ?? err}
      confirmLabel="Fusionner"
      canConfirm={!!rep && !!name.trim()}
      onCancel={p.onCancel}
      onConfirm={() =>
        guard(() => {
          const m = mergeUnits(p.edits, d.items, name, rep!)
          p.onCommit({
            edits: m.edits,
            label: `Fusion de subdivisions : ${m.unit.name}`,
            select: { layer: 'unit', ids: [m.unit.id] },
            message: `« ${m.unit.name} » regroupe ${d.items.length} subdivisions.`,
          })
        })
      }
    >
      <NameInput label="Nom de la nouvelle subdivision" value={name} onChange={setName} />
    </Dialog>
  )
}

function SplitUnit({ d, ...p }: Common & { d: Extract<Draft, { kind: 'unit-split' }> }) {
  const r = useResult(() => planSplitUnit(p.edits, d.target, d.line), [d])
  const [a, setA] = useState(d.target.name)
  const [b, setB] = useState(() => (r.value ? r.value.edits.units.custom[r.value.ids[1]].name : ''))
  const [err, guard] = useGuard()
  const plan = r.value
  usePreview(p.onPreview, useMemo(() => (plan ? [{ geometry: plan.preview[0], color: UNIT, opacity: 0.25 }, { geometry: plan.preview[1], color: '#fbbf24', opacity: 0.5 }] : []), [plan]))
  return (
    <Dialog
      icon="scissors"
      title={`Diviser ${d.target.name}`}
      stats={
        plan
          ? [
              { value: formatArea(areaKm2(plan.preview[0])), label: a || '—' },
              { value: formatArea(areaKm2(plan.preview[1])), label: b || '—' },
            ]
          : []
      }
      error={r.error ?? err}
      confirmLabel="Diviser"
      canConfirm={!!plan && !!a.trim() && !!b.trim()}
      onCancel={p.onCancel}
      onConfirm={() =>
        guard(() => {
          const [ia, ib] = plan!.ids
          const edits = patchUnitName(patchUnitName(plan!.edits, ia, a), ib, b)
          p.onCommit({
            edits,
            label: `Division : ${d.target.name}`,
            select: { layer: 'unit', ids: [ia, ib] },
            message: `${d.target.name} est divisé en « ${a.trim()} » et « ${b.trim()} ».`,
          })
        })
      }
    >
      <div className="two-cols">
        <NameInput label="Grande partie" value={a} onChange={setA} autoFocus={false} />
        <NameInput label="Petite partie (en jaune)" value={b} onChange={setB} />
      </div>
    </Dialog>
  )
}

function UnitZone({ d, ...p }: Common & { d: Extract<Draft, { kind: 'unit-zone' }> }) {
  const r = useResult(() => planUnitZone(p.edits, d.units, d.target, d.zone), [d])
  const [err, guard] = useGuard()
  const plan = r.value
  usePreview(p.onPreview, useMemo(() => (plan ? [{ geometry: plan.preview, color: UNIT, opacity: 0.5 }] : [{ geometry: d.zone, color: '#ffffff', opacity: 0.12 }]), [plan, d.zone]))
  return (
    <Dialog
      icon="zone"
      title={`Étendre ${d.target.name}`}
      subtitle="Les parties des subdivisions voisines comprises dans la zone la rejoignent."
      stats={
        plan
          ? [
              { value: `+${formatArea(plan.takenKm2)}`, label: 'absorbés' },
              { value: formatArea(areaKm2(plan.preview)), label: 'nouvelle superficie' },
            ]
          : []
      }
      error={r.error ?? err}
      confirmLabel="Déplacer la limite"
      canConfirm={!!plan}
      onCancel={p.onCancel}
      onConfirm={() =>
        guard(() => {
          const id = Object.values(plan!.edits.units.custom).find((c) => c.geometry === plan!.preview)?.id
          p.onCommit({
            edits: plan!.edits,
            label: `Limite déplacée : ${d.target.name}`,
            select: id ? { layer: 'unit', ids: [id] } : undefined,
            message: `${d.target.name} s’étend de ${formatArea(plan!.takenKm2)}.`,
          })
        })
      }
    />
  )
}

function DetachUnit({ d, ...p }: Common & { d: Extract<Draft, { kind: 'unit-detach' }> }) {
  const [color, setColor] = useState(() => contrastingColor(d.owner ? [d.owner.color] : []))
  const r = useResult(() => planDetachUnit(d.ctx, d.target), [d])
  const [name, setName] = useState(d.target.name)
  const [err, guard] = useGuard()
  const plan = r.value
  usePreview(p.onPreview, useMemo(() => (plan ? plan.preview.map((g) => ({ geometry: g, color })) : []), [plan, color]))
  return (
    <Dialog
      icon="flag"
      title={`Indépendance de ${d.target.name}`}
      subtitle={d.owner ? `${d.target.name} se sépare de ${d.owner.name} : ses limites deviennent des frontières.` : undefined}
      stats={plan ? [{ value: formatArea(plan.areaKm2), label: 'superficie' }] : []}
      warnings={plan?.warnings}
      error={r.error ?? err}
      confirmLabel="Proclamer l’indépendance"
      canConfirm={!!plan && !!name.trim()}
      onCancel={p.onCancel}
      onConfirm={() =>
        guard(() =>
          p.onCommit({
            edits: finalizeTerritory(plan!.edits, plan!.createdId!, name, color),
            label: `Indépendance : ${name.trim()}`,
            select: { layer: 'territory', ids: [plan!.createdId!] },
            message: `« ${name.trim()} » est désormais un territoire indépendant.`,
          }),
        )
      }
    >
      <NameInput label="Nom du nouveau territoire" value={name} onChange={setName} />
      <ColorField value={color} onChange={setColor} />
      {plan && <AffectedList items={plan.affected} />}
    </Dialog>
  )
}

function AttachUnit({ d, ...p }: Common & { d: Extract<Draft, { kind: 'unit-attach' }> }) {
  const r = useResult(() => planAttachUnit(d.ctx, d.target, d.to), [d])
  const [err, guard] = useGuard()
  const plan = r.value
  usePreview(p.onPreview, useMemo(() => (plan ? plan.preview.map((g) => ({ geometry: g, color: d.to.color })) : []), [plan, d.to.color]))
  return (
    <Dialog
      icon="link"
      title={`Rattacher ${d.target.name} à ${d.to.name}`}
      stats={plan ? [{ value: `+${formatArea(plan.areaKm2)}`, label: `pour ${d.to.name}` }] : []}
      warnings={plan?.warnings}
      error={r.error ?? err}
      confirmLabel="Rattacher"
      canConfirm={!!plan}
      onCancel={p.onCancel}
      onConfirm={() =>
        guard(() =>
          p.onCommit({
            edits: plan!.edits,
            label: `Rattachement : ${d.target.name} → ${d.to.name}`,
            select: { layer: 'unit', ids: [d.target.id] },
            message: `${d.target.name} appartient désormais à ${d.to.name}.`,
          }),
        )
      }
    >
      {plan && <AffectedList items={plan.affected} />}
    </Dialog>
  )
}

/* --- Eau ---------------------------------------------------------------------- */

function NewLake({ d, ...p }: Common & { d: Extract<Draft, { kind: 'lake' }> }) {
  const [name, setName] = useState('Nouveau lac')
  const [err, guard] = useGuard()
  usePreview(p.onPreview, useMemo(() => [{ geometry: d.zone, color: WATER, opacity: 0.8 }], [d.zone]))
  return (
    <Dialog
      icon="drop"
      title="Nouveau lac"
      stats={[{ value: formatArea(areaKm2(d.zone)), label: 'superficie' }]}
      error={err}
      confirmLabel="Créer le lac"
      canConfirm={!!name.trim()}
      onCancel={p.onCancel}
      onConfirm={() =>
        guard(() => {
          const r = createLake(p.edits, d.zone, name)
          p.onCommit({ edits: r.edits, label: `Lac : ${name.trim()}`, select: { layer: 'water', ids: [r.id] }, message: `Le lac « ${name.trim()} » se remplit.` })
        })
      }
    >
      <NameInput label="Nom du lac" value={name} onChange={setName} />
    </Dialog>
  )
}

function NewLine({ d, ...p }: Common & { d: Extract<Draft, { kind: 'line' }> }) {
  const canal = d.water === 'canal'
  const [name, setName] = useState(canal ? 'Nouveau canal' : 'Nouveau cours d’eau')
  const [err, guard] = useGuard()
  const length = useMemo(() => lineLengthKm(cleanLine(d.line)), [d])
  usePreview(p.onPreview, useMemo(() => [{ geometry: { type: 'LineString', coordinates: d.line } as LinearGeometry }], [d.line]))
  return (
    <Dialog
      icon={canal ? 'canal' : 'river'}
      title={canal ? 'Nouveau canal' : 'Nouveau cours d’eau'}
      stats={[
        { value: formatKm(length), label: 'longueur' },
        { value: d.line.length, label: 'points' },
      ]}
      error={err}
      confirmLabel="Créer"
      canConfirm={!!name.trim()}
      onCancel={p.onCancel}
      onConfirm={() =>
        guard(() => {
          const r = createLine(p.edits, d.line, d.water, name)
          p.onCommit({
            edits: r.edits,
            label: `${canal ? 'Canal' : 'Cours d’eau'} : ${name.trim()}`,
            select: { layer: 'water', ids: [r.id] },
            message: `« ${name.trim()} » coule sur ${formatKm(r.lengthKm)}.`,
          })
        })
      }
    >
      <NameInput label="Nom" value={name} onChange={setName} />
    </Dialog>
  )
}

function ReshapeLake({ d, ...p }: Common & { d: Extract<Draft, { kind: 'lake-reshape' }> }) {
  const r = useResult(() => reshapeLake(p.edits, d.target, d.zone, d.mode), [d])
  const [err, guard] = useGuard()
  const res = r.value
  const before = areaKm2(d.target.geometry as AreaGeometry)
  const after = res?.geometry ? areaKm2(res.geometry) : 0
  usePreview(p.onPreview, useMemo(() => (res?.geometry ? [{ geometry: res.geometry, color: WATER, opacity: 0.8 }] : [{ geometry: d.zone, color: '#ffffff', opacity: 0.15 }]), [res, d.zone]))
  return (
    <Dialog
      icon={d.mode === 'add' ? 'plus' : 'zone'}
      title={d.mode === 'add' ? `Agrandir ${d.target.name}` : `Assécher une partie de ${d.target.name}`}
      stats={
        res
          ? [
              { value: formatArea(before), label: 'avant' },
              { value: res.geometry ? formatArea(after) : 'asséché', label: 'après' },
            ]
          : []
      }
      warnings={res && !res.geometry ? ['Le lac disparaît entièrement.'] : undefined}
      error={r.error ?? err}
      confirmLabel="Appliquer"
      canConfirm={!!res}
      onCancel={p.onCancel}
      onConfirm={() =>
        guard(() =>
          p.onCommit({
            edits: res!.edits,
            label: `${d.mode === 'add' ? 'Agrandissement' : 'Assèchement'} : ${d.target.name}`,
            select: { layer: 'water', ids: res!.id ? [res!.id] : [] },
            message: res!.geometry ? `${d.target.name} mesure désormais ${formatArea(after)}.` : `${d.target.name} est asséché.`,
          }),
        )
      }
    />
  )
}

function MergeLakes({ d, ...p }: Common & { d: Extract<Draft, { kind: 'lake-merge' }> }) {
  const [mode, setMode] = useState<'union' | 'bridge'>('bridge')
  const [name, setName] = useState(() => (d.items.length === 2 ? `Lac ${d.items[0].name}-${d.items[1].name}` : 'Mer intérieure'))
  const r = useResult(() => mergeLakes(p.edits, d.items, 'aperçu', mode === 'bridge'), [d, mode])
  const [err, guard] = useGuard()
  const res = r.value
  const before = d.items.reduce((s, l) => s + areaKm2(l.geometry as AreaGeometry), 0)
  usePreview(p.onPreview, useMemo(() => (res ? [{ geometry: res.geometry, color: WATER, opacity: 0.8 }] : []), [res]))
  return (
    <Dialog
      icon="merge"
      title={`Réunir ${d.items.length} lacs`}
      subtitle={names(d.items)}
      stats={
        res
          ? [
              { value: formatArea(areaKm2(res.geometry)), label: 'superficie' },
              { value: `+${formatArea(Math.max(0, areaKm2(res.geometry) - before))}`, label: 'de terres inondées' },
            ]
          : []
      }
      error={r.error ?? err}
      confirmLabel="Réunir"
      canConfirm={!!res && !!name.trim()}
      onCancel={p.onCancel}
      onConfirm={() =>
        guard(() => {
          const m = mergeLakes(p.edits, d.items, name, mode === 'bridge')
          p.onCommit({ edits: m.edits, label: `Lacs réunis : ${name.trim()}`, select: { layer: 'water', ids: [m.id] }, message: `« ${name.trim()} » réunit ${d.items.length} lacs.` })
        })
      }
    >
      <Choice<"union" | "bridge">
        value={mode}
        options={[
          { id: 'bridge', label: 'Relier', hint: 'L’espace entre les lacs est inondé', icon: 'wave' },
          { id: 'union', label: 'Regrouper', hint: 'Mêmes contours, une seule entité', icon: 'merge' },
        ]}
        onChange={setMode}
      />
      <NameInput label="Nom" value={name} onChange={setName} autoFocus={false} />
    </Dialog>
  )
}

/* --- Aiguillage ---------------------------------------------------------------- */

export function OpDialog({ draft, ...p }: Common & { draft: Draft }) {
  switch (draft.kind) {
    case 'merge':
      return <MergeTerritories d={draft} {...p} />
    case 'split':
      return <SplitTerritory d={draft} {...p} />
    case 'zone':
      return <Zone d={draft} {...p} />
    case 'strait':
      return <Strait d={draft} {...p} />
    case 'unit-merge':
      return <MergeUnits d={draft} {...p} />
    case 'unit-split':
      return <SplitUnit d={draft} {...p} />
    case 'unit-zone':
      return <UnitZone d={draft} {...p} />
    case 'unit-detach':
      return <DetachUnit d={draft} {...p} />
    case 'unit-attach':
      return <AttachUnit d={draft} {...p} />
    case 'lake':
      return <NewLake d={draft} {...p} />
    case 'line':
      return <NewLine d={draft} {...p} />
    case 'lake-reshape':
      return <ReshapeLake d={draft} {...p} />
    case 'lake-merge':
      return <MergeLakes d={draft} {...p} />
  }
}
