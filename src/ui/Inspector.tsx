import { useEffect, useState, type ReactNode } from 'react'
import type { AreaGeometry, BaseData, Layer, LinearGeometry, Territory, Unit, Water } from '../core/types'
import { capitalsOf, populationOf, territoryAt } from '../core/world'
import { waterMeasure } from '../core/waterOps'
import { areaKm2, labelPoint, partCount } from '../geo/measure'
import { ColorPicker } from './ColorPicker'
import { Icon } from './Icon'
import { TOOLS, type ToolId } from './tools'
import { continentFr, formatArea, formatKm, formatPop, kindFr, unitTypeFr } from './format'

interface Props {
  base: BaseData
  world: Territory[]
  layer: Layer
  territories: Territory[]
  units: Unit[]
  water: Water[]
  /** Nom d'une subdivision d'origine (pour la composition des fusions). */
  unitName(id: string): string | undefined
  /** Message d'état des subdivisions (chargement, zoom insuffisant…). */
  unitStatus: string | null
  blocker(id: ToolId): string | null
  onTool(id: ToolId): void
  onRename(layer: Layer, id: string, name: string): void
  onRecolor(t: Territory, color: string): void
  onResetStyle(t: Territory): void
  onFocus(g: AreaGeometry | LinearGeometry): void
  onDeselect(id: string): void
  onClear(): void
}

function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="stat" title={hint}>
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
    </div>
  )
}

function NameField({ id, name, label, onRename }: { id: string; name: string; label: string; onRename(name: string): void }) {
  const [v, setV] = useState(name)
  useEffect(() => setV(name), [name, id])
  const commitName = () => {
    if (v.trim() && v.trim() !== name) onRename(v)
    else setV(name)
  }
  return (
    <div className="name-field">
      <input
        value={v}
        maxLength={80}
        onChange={(e) => setV(e.target.value)}
        onBlur={commitName}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
          if (e.key === 'Escape') {
            setV(name)
            ;(e.target as HTMLInputElement).blur()
          }
        }}
        aria-label={label}
      />
      <Icon name="pencil" size={15} className="name-pencil" />
    </div>
  )
}

/** Bouton d'outil contextuel (désactivé avec explication si l'outil ne s'applique pas). */
function Act({ id, p, label }: { id: ToolId; p: Props; label?: string }) {
  const t = TOOLS[id]
  const blocked = p.blocker(id)
  if (blocked) return null
  return (
    <button className="btn ghost" onClick={() => p.onTool(id)} title={t.title}>
      <Icon name={t.icon} size={16} /> {label ?? t.label}
    </button>
  )
}

const ORIGIN: Record<string, string> = {
  merge: 'Territoire fusionné',
  split: 'Issu d’une partition',
  zone: 'Territoire créé',
  land: 'Terre nouvelle',
  unit: 'Ancienne subdivision',
}

function territoryBadge(t: Territory): string {
  const c = t.custom
  if (!c) return kindFr(t.base!.kind)
  if (c.origin === 'reshape') return `${t.base ? kindFr(t.base.kind) : 'Territoire'} · frontières modifiées`
  return ORIGIN[c.origin] ?? 'Territoire créé'
}

function TerritoryView({ t, p }: { t: Territory; p: Props }) {
  const area = areaKm2(t.geometry)
  const pop = populationOf(p.base, t)
  const caps = capitalsOf(p.base, t)
  const b = t.base
  const members = t.custom?.members ?? []
  const origins = t.baseIds.map((id) => p.base.territories.get(id)?.info).filter((x) => !!x)
  const continents = [...new Set(origins.map((m) => continentFr(m.continent)))]

  return (
    <>
      <div className="inspector-head" style={{ ['--tcolor' as string]: t.color }}>
        <div className="badge">{territoryBadge(t)}</div>
        <NameField id={t.id} name={t.name} label="Nom du territoire" onRename={(n) => p.onRename('territory', t.id, n)} />
        {b && (t.name !== b.name || b.formal) && <div className="formal">{t.name !== b.name ? `Nom d'origine : ${b.name}` : b.formal}</div>}
      </div>

      <section>
        <h4>Couleur</h4>
        <ColorPicker value={t.color} onChange={(c) => p.onRecolor(t, c)} />
      </section>

      <section className="stats">
        <Stat label="Superficie" value={formatArea(area)} hint="Calculée à partir de la géométrie (surface géodésique)" />
        <Stat
          label="Population"
          value={pop.value ? `${pop.estimated ? '≈ ' : ''}${pop.complete ? '' : '≥ '}${formatPop(pop.value)}` : '—'}
          hint={pop.estimated ? 'Estimation au prorata de la superficie reprise à chaque territoire d’origine' : b?.pop_year ? `Estimation ${b.pop_year} (Natural Earth)` : undefined}
        />
        <Stat label={caps.length > 1 ? 'Capitales' : 'Capitale'} value={caps.length ? caps.map((c) => c.name).join(', ') : '—'} />
        <Stat label={continents.length > 1 ? 'Continents' : 'Continent'} value={continents.join(', ') || '—'} />
        {b && <Stat label="Sous-région" value={b.subregion} />}
        {b && b.sovereign !== b.name_en && b.kind !== 'Sovereign country' && <Stat label="Rattachement" value={b.sovereign} />}
        {b?.iso_a3 && <Stat label="Code ISO" value={b.iso_a3} />}
        <Stat label="Parties" value={partCount(t.geometry)} hint="Nombre de polygones (île, exclave…)" />
      </section>

      {t.custom && origins.length > 1 && (
        <section>
          <h4>
            {members.length ? 'Composition' : 'Territoires d’origine'} ({origins.length})
          </h4>
          <div className="chips">
            {origins.map((m) => (
              <span key={m.id} className="chip" title={`${Math.round((t.shares[m.id] ?? 0) * 100)} % de sa superficie d’origine`}>
                {m.name}
                {t.shares[m.id] < 0.999 && <small> {Math.max(1, Math.round(t.shares[m.id] * 100))} %</small>}
              </span>
            ))}
          </div>
        </section>
      )}

      <section className="actions">
        <button className="btn ghost" onClick={() => p.onFocus(t.geometry)}>
          <Icon name="target" size={16} /> Centrer
        </button>
        <Act id="split" p={p} />
        <Act id="vertex" p={p} />
        <Act id="dissolve" p={p} />
        {t.source === 'base' && t.modified && (
          <button className="btn ghost" onClick={() => p.onResetStyle(t)}>
            <Icon name="reset" size={16} /> Rétablir l'original
          </button>
        )}
      </section>
      <p className="tip">Maj + clic pour sélectionner d’autres territoires et les fusionner. Passez au niveau « Subdivisions » pour redécouper l’intérieur.</p>
    </>
  )
}

const UNIT_ORIGIN: Record<string, string> = {
  merge: 'Subdivisions fusionnées',
  region: 'Région regroupée',
  split: 'Subdivision divisée',
  reshape: 'Limites modifiées',
}

function UnitView({ u, p }: { u: Unit; p: Props }) {
  const owner = territoryAt(p.world, labelPoint(u.geometry))
  const country = p.base.territories.get(u.country)?.info
  const type = u.base ? unitTypeFr(u.base.type_en, u.base.type) : (u.custom?.type ?? 'Subdivision')
  const members = u.custom?.members ?? []
  return (
    <>
      <div className="inspector-head unit" style={{ ['--tcolor' as string]: owner?.color ?? '#22d3ee' }}>
        <div className="badge">{u.custom ? `${UNIT_ORIGIN[u.custom.origin]}` : type}</div>
        <NameField id={u.id} name={u.name} label="Nom de la subdivision" onRename={(n) => p.onRename('unit', u.id, n)} />
        {u.base?.local && u.base.local !== u.name && <div className="formal">Nom local : {u.base.local}</div>}
      </div>
      <section className="stats">
        <Stat label="Superficie" value={formatArea(areaKm2(u.geometry))} />
        <Stat label="Type" value={type} />
        {u.base?.region && <Stat label="Région" value={u.base.region} />}
        <Stat label="Pays d’origine" value={country?.name ?? u.country} />
        <Stat
          label="Appartient à"
          value={
            owner ? (
              <span className="owner">
                <i className="dot" style={{ background: owner.color }} />
                {owner.name}
              </span>
            ) : (
              '—'
            )
          }
          hint="Territoire qui contient aujourd’hui cette subdivision"
        />
        {u.base?.iso && <Stat label="Code" value={u.base.iso} />}
        <Stat label="Parties" value={partCount(u.geometry)} />
      </section>
      {members.length > 0 && (
        <section>
          <h4>Composition ({u.custom!.baseIds.length})</h4>
          <div className="chips">
            {u.custom!.baseIds.slice(0, 40).map((id) => (
              <span key={id} className="chip">
                {p.unitName(id) ?? id}
              </span>
            ))}
            {u.custom!.baseIds.length > 40 && <span className="chip">+{u.custom!.baseIds.length - 40}</span>}
          </div>
        </section>
      )}
      <section className="actions">
        <button className="btn ghost" onClick={() => p.onFocus(u.geometry)}>
          <Icon name="target" size={16} /> Centrer
        </button>
        <Act id="unit-detach" p={p} />
        <Act id="unit-attach" p={p} label="Rattacher à…" />
        <Act id="unit-split" p={p} />
        <Act id="unit-zone" p={p} label="Étendre" />
        <Act id="vertex" p={p} />
        <Act id="dissolve" p={p} />
        <Act id="unit-regions" p={p} label="Regrouper par régions" />
      </section>
      <p className="tip">Maj + clic pour sélectionner plusieurs subdivisions et les fusionner.</p>
    </>
  )
}

const WATER_KIND = { lake: 'Lac', river: 'Cours d’eau', canal: 'Canal' } as const

function WaterView({ w, p }: { w: Water; p: Props }) {
  const m = waterMeasure(w)
  const origin = !w.custom ? 'Natural Earth' : w.custom.origin === 'draw' ? 'Créé' : w.custom.origin === 'merge' ? 'Fusion' : 'Modifié'
  return (
    <>
      <div className="inspector-head water" style={{ ['--tcolor' as string]: '#38bdf8' }}>
        <div className="badge">
          {WATER_KIND[w.kind]}
          {w.custom?.origin === 'draw' ? ' créé' : ''}
        </div>
        <NameField id={w.id} name={w.name} label="Nom" onRename={(n) => p.onRename('water', w.id, n)} />
      </div>
      <section className="stats">
        <Stat label={m.label} value={w.kind === 'lake' ? formatArea(m.value) : formatKm(m.value)} />
        <Stat label="Origine" value={origin} />
        {w.kind === 'lake' && <Stat label="Parties" value={partCount(w.geometry as AreaGeometry)} />}
      </section>
      <section className="actions">
        <button className="btn ghost" onClick={() => p.onFocus(w.geometry)}>
          <Icon name="target" size={16} /> Centrer
        </button>
        <Act id="lake-add" p={p} />
        <Act id="lake-remove" p={p} />
        <Act id="vertex" p={p} />
        <Act id="delete" p={p} />
      </section>
    </>
  )
}

function Multi({ p }: { p: Props }) {
  const items: { id: string; name: string; color: string; size: string; value: number }[] =
    p.layer === 'territory'
      ? p.territories.map((t) => ({ id: t.id, name: t.name, color: t.color, size: formatArea(areaKm2(t.geometry)), value: areaKm2(t.geometry) }))
      : p.layer === 'unit'
        ? p.units.map((u) => ({ id: u.id, name: u.name, color: '#22d3ee', size: formatArea(areaKm2(u.geometry)), value: areaKm2(u.geometry) }))
        : p.water.map((w) => {
            const m = waterMeasure(w)
            return { id: w.id, name: w.name, color: '#38bdf8', size: w.kind === 'lake' ? formatArea(m.value) : formatKm(m.value), value: w.kind === 'lake' ? m.value : 0 }
          })
  const total = items.reduce((s, x) => s + x.value, 0)
  const pop = p.layer === 'territory' ? p.territories.reduce((s, t) => s + populationOf(p.base, t).value, 0) : 0
  const noun = p.layer === 'territory' ? 'territoires' : p.layer === 'unit' ? 'subdivisions' : 'éléments d’eau'
  const mergeId: ToolId = p.layer === 'territory' ? 'merge' : p.layer === 'unit' ? 'unit-merge' : 'lake-merge'
  const mergeBlocked = p.blocker(mergeId)
  return (
    <>
      <div className="inspector-head multi">
        <div className="badge">Sélection multiple</div>
        <h3>
          {items.length} {noun}
        </h3>
      </div>
      <ul className="selection-list">
        {items.map((t) => (
          <li key={t.id}>
            <span className="dot" style={{ background: t.color }} />
            <span className="label">{t.name}</span>
            <span className="sub">{t.size}</span>
            <button className="icon-btn small" onClick={() => p.onDeselect(t.id)} aria-label={`Retirer ${t.name}`}>
              <Icon name="close" size={14} />
            </button>
          </li>
        ))}
      </ul>
      <section className="stats">
        {total > 0 && <Stat label="Superficie totale" value={formatArea(total)} />}
        {pop > 0 && <Stat label="Population totale" value={formatPop(pop)} />}
      </section>
      <section className="actions column">
        {!mergeBlocked && (
          <button className="btn primary big" onClick={() => p.onTool(mergeId)}>
            <Icon name="merge" /> {p.layer === 'territory' ? 'Fusionner en un territoire' : p.layer === 'unit' ? 'Fusionner les subdivisions' : 'Réunir les lacs'}
          </button>
        )}
        {p.layer === 'water' && <Act id="delete" p={p} label="Supprimer la sélection" />}
        <button className="btn ghost" onClick={p.onClear}>
          Tout désélectionner
        </button>
      </section>
    </>
  )
}

const EMPTY: Record<Layer, { icon: 'pointer' | 'grid' | 'drop'; title: string; text: ReactNode }> = {
  territory: {
    icon: 'pointer',
    title: 'Choisissez un territoire',
    text: (
      <>
        <p>Cliquez sur un pays pour afficher ses informations, le renommer, le recolorer, le couper ou retoucher ses frontières.</p>
        <p>
          <kbd>Maj</kbd> + clic pour en sélectionner plusieurs, puis fusionnez-les : leurs frontières communes disparaissent réellement.
        </p>
        <p>Les outils Zone, Île et Détroit se dessinent directement sur la carte.</p>
      </>
    ),
  },
  unit: {
    icon: 'grid',
    title: 'Choisissez une subdivision',
    text: (
      <>
        <p>Régions, provinces, États fédérés… Cliquez sur une subdivision pour la renommer, la fusionner, la diviser, la rendre indépendante ou la rattacher à un autre pays.</p>
      </>
    ),
  },
  water: {
    icon: 'drop',
    title: 'Lacs, fleuves et canaux',
    text: (
      <>
        <p>Cliquez sur un lac ou une rivière pour le modifier, ou créez-en de nouveaux avec les outils Lac, Rivière et Canal.</p>
        <p>
          <kbd>Maj</kbd> + clic sur plusieurs lacs pour les réunir en une mer intérieure.
        </p>
      </>
    ),
  },
}

export function Inspector(p: Props) {
  const n = p.layer === 'territory' ? p.territories.length : p.layer === 'unit' ? p.units.length : p.water.length
  if (!n) {
    const e = EMPTY[p.layer]
    return (
      <aside className="panel inspector empty-state">
        <div className="empty-illu">
          <Icon name={e.icon} size={28} />
        </div>
        <h3>{e.title}</h3>
        {e.text}
        {p.layer === 'unit' && p.unitStatus && <p className="status-note">{p.unitStatus}</p>}
      </aside>
    )
  }
  return (
    <aside className="panel inspector">
      {n > 1 ? (
        <Multi p={p} />
      ) : p.layer === 'territory' ? (
        <TerritoryView t={p.territories[0]} p={p} />
      ) : p.layer === 'unit' ? (
        <UnitView u={p.units[0]} p={p} />
      ) : (
        <WaterView w={p.water[0]} p={p} />
      )}
    </aside>
  )
}
