import { useEffect, useState, type ReactNode } from 'react'
import type { BaseData, Territory } from '../core/types'
import { capitalsOf, populationOf } from '../core/world'
import { areaKm2, partCount } from '../geo/measure'
import { ColorPicker } from './ColorPicker'
import { Icon } from './Icon'
import { continentFr, formatArea, formatPop, kindFr } from './format'

interface Props {
  base: BaseData
  selected: Territory[]
  onRename(t: Territory, name: string): void
  onRecolor(t: Territory, color: string): void
  onResetStyle(t: Territory): void
  onDissolve(t: Territory): void
  onFocus(t: Territory): void
  onDeselect(id: string): void
  onMerge(): void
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

function NameField({ t, onRename }: { t: Territory; onRename(name: string): void }) {
  const [v, setV] = useState(t.name)
  useEffect(() => setV(t.name), [t.name, t.id])
  const commitName = () => {
    if (v.trim() && v.trim() !== t.name) onRename(v)
    else setV(t.name)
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
            setV(t.name)
            ;(e.target as HTMLInputElement).blur()
          }
        }}
        aria-label="Nom du territoire"
      />
      <Icon name="pencil" size={15} className="name-pencil" />
    </div>
  )
}

function Single({ base, t, ...p }: Omit<Props, 'selected'> & { t: Territory }) {
  const area = areaKm2(t.geometry)
  const pop = populationOf(base, t)
  const caps = capitalsOf(base, t)
  const b = t.base
  const members = t.baseIds.map((id) => base.territories.get(id)!.info)
  const continents = [...new Set(members.map((m) => continentFr(m.continent)))]

  return (
    <>
      <div className="inspector-head" style={{ ['--tcolor' as string]: t.color }}>
        <div className="badge">{t.source === 'custom' ? 'Territoire créé' : kindFr(b!.kind)}</div>
        <NameField t={t} onRename={(n) => p.onRename(t, n)} />
        {b && (t.name !== b.name || b.formal) && (
          <div className="formal">{t.name !== b.name ? `Nom d'origine : ${b.name}` : b.formal}</div>
        )}
      </div>

      <section>
        <h4>Couleur</h4>
        <ColorPicker value={t.color} onChange={(c) => p.onRecolor(t, c)} />
      </section>

      <section className="stats">
        <Stat label="Superficie" value={formatArea(area)} hint="Calculée à partir de la géométrie (surface géodésique)" />
        <Stat
          label="Population"
          value={pop.value ? `${pop.complete ? '' : '≥ '}${formatPop(pop.value)}` : '—'}
          hint={b?.pop_year ? `Estimation ${b.pop_year} (Natural Earth)` : 'Somme des estimations d’origine'}
        />
        <Stat
          label={caps.length > 1 ? 'Capitales' : 'Capitale'}
          value={caps.length ? caps.map((c) => c.name).join(', ') : '—'}
        />
        <Stat label={continents.length > 1 ? 'Continents' : 'Continent'} value={continents.join(', ')} />
        {b && <Stat label="Sous-région" value={b.subregion} />}
        {b && b.sovereign !== b.name_en && b.kind !== 'Sovereign country' && <Stat label="Rattachement" value={b.sovereign} />}
        {b?.iso_a3 && <Stat label="Code ISO" value={b.iso_a3} />}
        <Stat label="Parties" value={partCount(t.geometry)} hint="Nombre de polygones (île, exclave…)" />
      </section>

      {t.custom && (
        <section>
          <h4>Composition ({members.length})</h4>
          <div className="chips">
            {members.map((m) => (
              <span key={m.id} className="chip">
                {m.name}
              </span>
            ))}
          </div>
        </section>
      )}

      <section className="actions">
        <button className="btn ghost" onClick={() => p.onFocus(t)}>
          <Icon name="target" size={16} /> Centrer
        </button>
        {t.source === 'custom' ? (
          <button className="btn ghost" onClick={() => p.onDissolve(t)} title="Rétablir les territoires qui le composent">
            <Icon name="split" size={16} /> Dissocier
          </button>
        ) : (
          t.modified && (
            <button className="btn ghost" onClick={() => p.onResetStyle(t)}>
              <Icon name="reset" size={16} /> Rétablir l'original
            </button>
          )
        )}
      </section>
      <p className="tip">Maj + clic sur la carte pour ajouter d'autres territoires à la sélection et les fusionner.</p>
    </>
  )
}

function Multi({ base, selected, onDeselect, onMerge, onClear }: Props) {
  const totalArea = selected.reduce((s, t) => s + areaKm2(t.geometry), 0)
  const pops = selected.map((t) => populationOf(base, t))
  const totalPop = pops.reduce((s, p) => s + p.value, 0)
  return (
    <>
      <div className="inspector-head multi">
        <div className="badge">Sélection multiple</div>
        <h3>{selected.length} territoires</h3>
      </div>
      <ul className="selection-list">
        {selected.map((t) => (
          <li key={t.id}>
            <span className="dot" style={{ background: t.color }} />
            <span className="label">{t.name}</span>
            <span className="sub">{formatArea(areaKm2(t.geometry))}</span>
            <button className="icon-btn small" onClick={() => onDeselect(t.id)} aria-label={`Retirer ${t.name}`}>
              <Icon name="close" size={14} />
            </button>
          </li>
        ))}
      </ul>
      <section className="stats">
        <Stat label="Superficie totale" value={formatArea(totalArea)} />
        <Stat label="Population totale" value={totalPop ? formatPop(totalPop) : '—'} />
      </section>
      <section className="actions column">
        <button className="btn primary big" onClick={onMerge}>
          <Icon name="merge" /> Fusionner en un territoire
        </button>
        <button className="btn ghost" onClick={onClear}>
          Tout désélectionner
        </button>
      </section>
    </>
  )
}

export function Inspector(props: Props) {
  const { selected } = props
  if (!selected.length) {
    return (
      <aside className="panel inspector empty-state">
        <div className="empty-illu">
          <Icon name="pointer" size={28} />
        </div>
        <h3>Choisissez un territoire</h3>
        <p>Cliquez sur un pays pour afficher ses informations, le renommer ou changer sa couleur.</p>
        <p>
          <kbd>Maj</kbd> + clic pour en sélectionner plusieurs, puis fusionnez-les : leurs frontières communes disparaissent
          réellement.
        </p>
      </aside>
    )
  }
  return (
    <aside className="panel inspector">
      {selected.length === 1 ? <Single {...props} t={selected[0]} /> : <Multi {...props} />}
    </aside>
  )
}
