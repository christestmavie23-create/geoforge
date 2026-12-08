import { useEffect, useState } from 'react'
import { SWATCHES, isHexColor } from '../core/palette'

/** Sélecteur de couleur : nuancier + couleur libre (sélecteur natif ou code hexadécimal). */
export function ColorPicker({ value, onChange }: { value: string; onChange(c: string): void }) {
  const [text, setText] = useState(value)
  useEffect(() => setText(value), [value])
  return (
    <div className="color-picker">
      <div className="swatches">
        {SWATCHES.map((c) => (
          <button
            key={c}
            type="button"
            className={`swatch ${c.toLowerCase() === value.toLowerCase() ? 'active' : ''}`}
            style={{ background: c }}
            title={c}
            aria-label={`Couleur ${c}`}
            onClick={() => onChange(c)}
          />
        ))}
      </div>
      <div className="color-free">
        <input type="color" value={isHexColor(value) ? value : '#888888'} onChange={(e) => onChange(e.target.value)} aria-label="Couleur libre" />
        <input
          className="hex"
          value={text}
          maxLength={7}
          spellCheck={false}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => (isHexColor(text) ? onChange(text) : setText(value))}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          aria-label="Code couleur"
        />
      </div>
    </div>
  )
}
