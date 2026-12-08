import { useEffect, useRef, useState } from 'react'
import type { Territory } from '../core/types'
import type { MergeReport } from '../geo/merge'
import { ColorPicker } from './ColorPicker'
import { Icon } from './Icon'
import { formatArea, formatKm } from './format'

interface Props {
  territories: Territory[]
  report: MergeReport
  defaultName: string
  defaultColor: string
  onColorChange(c: string): void
  onConfirm(name: string, color: string): void
  onCancel(): void
}

/**
 * Fenêtre de fusion : l'union géométrique est déjà calculée et affichée en aperçu sur
 * la carte ; l'utilisateur choisit le nom et la couleur avant de valider.
 */
export function MergeDialog({ territories, report, defaultName, defaultColor, onColorChange, onConfirm, onCancel }: Props) {
  const [name, setName] = useState(defaultName)
  const [color, setColor] = useState(defaultColor)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    input.current?.select()
  }, [])
  const valid = name.trim().length > 0

  return (
    <div className="dialog-wrap" role="dialog" aria-modal="true" aria-labelledby="merge-title">
      <form
        className="dialog"
        onSubmit={(e) => {
          e.preventDefault()
          if (valid) onConfirm(name, color)
        }}
        onKeyDown={(e) => e.key === 'Escape' && onCancel()}
      >
        <header>
          <span className="dialog-icon">
            <Icon name="merge" />
          </span>
          <div>
            <h3 id="merge-title">Fusionner {territories.length} territoires</h3>
            <p className="muted">{territories.map((t) => t.name).join(' · ')}</p>
          </div>
        </header>

        <label className="field">
          <span>Nom du nouveau territoire</span>
          <input ref={input} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} autoFocus />
        </label>
        <div className="field">
          <span>Couleur</span>
          <ColorPicker
            value={color}
            onChange={(c) => {
              setColor(c)
              onColorChange(c)
            }}
          />
        </div>

        <div className="merge-stats">
          <div>
            <strong>{formatArea(report.areaKm2)}</strong>
            <span>superficie</span>
          </div>
          <div>
            <strong>{formatKm(report.removedBorderKm)}</strong>
            <span>de frontières supprimées</span>
          </div>
          <div>
            <strong>{report.parts}</strong>
            <span>{report.parts > 1 ? 'parties (îles, exclaves)' : 'bloc d’un seul tenant'}</span>
          </div>
        </div>

        {report.warnings.length > 0 && (
          <ul className="warnings">
            {report.warnings.map((w) => (
              <li key={w}>
                <Icon name="info" size={16} /> {w}
              </li>
            ))}
          </ul>
        )}

        <footer>
          <button type="button" className="btn ghost" onClick={onCancel}>
            Annuler
          </button>
          <button type="submit" className="btn primary" disabled={!valid}>
            <Icon name="check" size={16} /> Créer le territoire
          </button>
        </footer>
      </form>
    </div>
  )
}
