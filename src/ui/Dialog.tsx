import type { ReactNode } from 'react'
import { Icon, type IconName } from './Icon'

interface Props {
  icon: IconName
  title: string
  subtitle?: string
  children?: ReactNode
  stats?: { value: ReactNode; label: string }[]
  warnings?: string[]
  error?: string | null
  confirmLabel: string
  canConfirm: boolean
  busy?: boolean
  onConfirm(): void
  onCancel(): void
}

/**
 * Fenêtre d'opération, ancrée en bas de l'écran pour laisser l'aperçu visible sur la carte.
 */
export function Dialog(p: Props) {
  return (
    <div className="dialog-wrap" role="dialog" aria-modal="true" aria-labelledby="dialog-title">
      <form
        className="dialog"
        onSubmit={(e) => {
          e.preventDefault()
          if (p.canConfirm && !p.error) p.onConfirm()
        }}
        onKeyDown={(e) => e.key === 'Escape' && p.onCancel()}
      >
        <header>
          <span className="dialog-icon">
            <Icon name={p.icon} />
          </span>
          <div>
            <h3 id="dialog-title">{p.title}</h3>
            {p.subtitle && <p className="muted">{p.subtitle}</p>}
          </div>
        </header>
        {p.children}
        {p.stats && p.stats.length > 0 && !p.error && (
          <div className="merge-stats" style={{ gridTemplateColumns: `repeat(${Math.min(p.stats.length, 3)}, 1fr)` }}>
            {p.stats.map((s) => (
              <div key={s.label}>
                <strong>{s.value}</strong>
                <span>{s.label}</span>
              </div>
            ))}
          </div>
        )}
        {p.error && (
          <ul className="warnings error">
            <li>
              <Icon name="warning" size={16} /> {p.error}
            </li>
          </ul>
        )}
        {!p.error && p.warnings && p.warnings.length > 0 && (
          <ul className="warnings">
            {p.warnings.map((w) => (
              <li key={w}>
                <Icon name="info" size={16} /> {w}
              </li>
            ))}
          </ul>
        )}
        <footer>
          <button type="button" className="btn ghost" onClick={p.onCancel}>
            Annuler
          </button>
          <button type="submit" className="btn primary" disabled={!p.canConfirm || !!p.error || p.busy}>
            <Icon name="check" size={16} /> {p.confirmLabel}
          </button>
        </footer>
      </form>
    </div>
  )
}

export function Choice<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T
  options: { id: T; label: string; hint: string; icon: IconName; disabled?: string }[]
  onChange(v: T): void
}) {
  return (
    <div className="choices" role="radiogroup">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={value === o.id}
          className={`choice ${value === o.id ? 'on' : ''}`}
          disabled={!!o.disabled}
          title={o.disabled}
          onClick={() => onChange(o.id)}
        >
          <Icon name={o.icon} size={18} />
          <span className="choice-label">{o.label}</span>
          <span className="choice-hint">{o.disabled ?? o.hint}</span>
        </button>
      ))}
    </div>
  )
}
