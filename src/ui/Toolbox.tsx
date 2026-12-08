import type { History } from '../core/history'
import type { EditState, Territory } from '../core/types'
import { PALETTES } from '../core/palette'
import type { LayerGroup } from '../map/style'
import { Icon } from './Icon'

interface Props {
  selected: Territory[]
  layers: Record<LayerGroup, boolean>
  projection: 'globe' | 'mercator'
  palette: string
  history: History<EditState>
  stats: { territories: number; created: number; restyled: number }
  onMerge(): void
  onDissolve(): void
  onClear(): void
  onToggleLayer(l: LayerGroup): void
  onProjection(p: 'globe' | 'mercator'): void
  onPalette(id: string): void
}

const LAYER_LABELS: Record<LayerGroup, string> = {
  territories: 'Territoires',
  labels: 'Noms des territoires',
  cities: 'Villes et capitales',
  hydro: 'Lacs et fleuves',
  graticule: 'Méridiens et parallèles',
}

export function Toolbox(p: Props) {
  const n = p.selected.length
  const canDissolve = n === 1 && p.selected[0].source === 'custom'
  const recent = [...p.history.past.slice(-5).map((x) => ({ ...x, kind: 'past' })), { label: p.history.presentLabel, kind: 'present' }]
    .filter((x) => x.label)
    .reverse()

  return (
    <aside className="panel toolbox">
      <section>
        <h4>
          <Icon name="sparkles" size={15} /> Forger
        </h4>
        <div className="tool-grid">
          <button className="tool" disabled={n < 2} onClick={p.onMerge} title="Fusionner les territoires sélectionnés (F)">
            <Icon name="merge" size={20} />
            <span>Fusionner</span>
          </button>
          <button className="tool" disabled={!canDissolve} onClick={p.onDissolve} title="Rétablir les composants d'un territoire créé">
            <Icon name="split" size={20} />
            <span>Dissocier</span>
          </button>
          <button className="tool" disabled={!n} onClick={p.onClear} title="Désélectionner (Échap)">
            <Icon name="close" size={20} />
            <span>Désélect.</span>
          </button>
        </div>
        <p className="hint">
          {n === 0 && 'Cliquez un territoire pour commencer.'}
          {n === 1 && <>Ajoutez des voisins avec <kbd>Maj</kbd> + clic.</>}
          {n >= 2 && <>{n} territoires prêts à fusionner.</>}
        </p>
      </section>

      <section>
        <h4>
          <Icon name="layers" size={15} /> Couches
        </h4>
        {(Object.keys(LAYER_LABELS) as LayerGroup[]).map((l) => (
          <label key={l} className="toggle">
            <input type="checkbox" checked={p.layers[l]} onChange={() => p.onToggleLayer(l)} />
            <span className="switch" />
            {LAYER_LABELS[l]}
          </label>
        ))}
        <div className="segmented" role="radiogroup" aria-label="Projection">
          <button className={p.projection === 'globe' ? 'on' : ''} onClick={() => p.onProjection('globe')}>
            <Icon name="globe" size={15} /> Globe
          </button>
          <button className={p.projection === 'mercator' ? 'on' : ''} onClick={() => p.onProjection('mercator')}>
            <Icon name="map" size={15} /> Plan
          </button>
        </div>
      </section>

      <section>
        <h4>
          <Icon name="palette" size={15} /> Palette
        </h4>
        <div className="palettes">
          {PALETTES.map((pal) => (
            <button key={pal.id} className={`palette ${pal.id === p.palette ? 'on' : ''}`} onClick={() => p.onPalette(pal.id)} title={pal.label}>
              <span className="palette-strip">
                {pal.colors.slice(0, 6).map((c) => (
                  <i key={c} style={{ background: c }} />
                ))}
              </span>
              <span>{pal.label}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="grow">
        <h4>
          <Icon name="history" size={15} /> Historique
        </h4>
        <ol className="history">
          {recent.map((h, i) => (
            <li key={i} className={h.kind}>
              {h.label}
            </li>
          ))}
        </ol>
        <div className="world-stats">
          <span>
            <b>{p.stats.territories}</b> territoires
          </span>
          <span>
            <b>{p.stats.created}</b> créés
          </span>
          <span>
            <b>{p.stats.restyled}</b> retouchés
          </span>
        </div>
      </section>
    </aside>
  )
}
