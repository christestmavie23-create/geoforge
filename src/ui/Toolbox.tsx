import type { ReactNode } from 'react'
import type { History } from '../core/history'
import type { EditState, Layer } from '../core/types'
import { PALETTES } from '../core/palette'
import type { LayerGroup } from '../map/style'
import { Icon } from './Icon'
import { LEVEL_TOOLS, LEVELS, TOOLS, type ToolId } from './tools'

interface Props {
  level: Layer
  onLevel(l: Layer): void
  blocker(id: ToolId): string | null
  activeTool: ToolId | null
  onTool(id: ToolId): void
  hint: ReactNode
  layers: Record<LayerGroup, boolean>
  projection: 'globe' | 'mercator'
  palette: string
  history: History<EditState>
  stats: { territories: number; created: number; units: number; water: number }
  onToggleLayer(l: LayerGroup): void
  onProjection(p: 'globe' | 'mercator'): void
  onPalette(id: string): void
}

const LAYER_LABELS: Record<LayerGroup, string> = {
  territories: 'Territoires',
  labels: 'Noms des territoires',
  units: 'Subdivisions',
  cities: 'Villes et capitales',
  hydro: 'Lacs et fleuves',
  graticule: 'Méridiens et parallèles',
}

export function Toolbox(p: Props) {
  const recent = [...p.history.past.slice(-6).map((x) => ({ ...x, kind: 'past' })), { label: p.history.presentLabel, kind: 'present' }]
    .filter((x) => x.label)
    .reverse()

  return (
    <aside className="panel toolbox">
      <section>
        <div className="levels" role="tablist" aria-label="Niveau d’édition">
          {LEVELS.map((l, i) => (
            <button
              key={l.id}
              role="tab"
              aria-selected={p.level === l.id}
              className={p.level === l.id ? 'on' : ''}
              onClick={() => p.onLevel(l.id)}
              title={`${l.label} (${i + 1})`}
            >
              <Icon name={l.icon} size={16} />
              {l.label}
            </button>
          ))}
        </div>
        <div className="tool-grid">
          {LEVEL_TOOLS[p.level].map((id) => {
            const t = TOOLS[id]
            const blocked = p.blocker(id)
            return (
              <button
                key={id}
                className={`tool ${p.activeTool === id ? 'active' : ''}`}
                disabled={!!blocked}
                onClick={() => p.onTool(id)}
                title={blocked ? `${t.title}\n${blocked}` : t.title}
                data-tool={id}
              >
                <Icon name={t.icon} size={20} />
                <span>{t.label}</span>
              </button>
            )
          })}
        </div>
        <p className="hint">{p.hint}</p>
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
            <b>{p.stats.units}</b> subdiv.
          </span>
          <span>
            <b>{p.stats.water}</b> eaux
          </span>
        </div>
      </section>
    </aside>
  )
}
