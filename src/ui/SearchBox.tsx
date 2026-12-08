import { useMemo, useRef, useState } from 'react'
import type { BaseData, Territory } from '../core/types'
import { Icon } from './Icon'
import { formatPop, norm } from './format'

export type SearchHit =
  | { kind: 'territory'; id: string; label: string; sub: string; color: string }
  | { kind: 'city'; label: string; sub: string; coordinates: [number, number]; capital: boolean }

interface Props {
  base: BaseData
  world: Territory[]
  onPick(hit: SearchHit): void
}

/** Recherche de territoires (noms actuels, d'origine et anglais) et de villes. */
export function SearchBox({ base, world, onPick }: Props) {
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const input = useRef<HTMLInputElement>(null)

  const index = useMemo(() => {
    const items: { keys: string[]; hit: SearchHit; weight: number }[] = []
    for (const t of world) {
      const keys = [t.name]
      for (const id of t.baseIds) {
        const b = base.territories.get(id)?.info
        if (b) keys.push(b.name, b.name_en, b.iso_a3 ?? '')
      }
      const sub =
        t.source === 'custom'
          ? `Territoire créé · ${t.baseIds.length} composantes`
          : t.name !== t.base!.name
            ? `ex-${t.base!.name}`
            : t.base!.subregion
      items.push({ keys: keys.filter(Boolean).map(norm), hit: { kind: 'territory', id: t.id, label: t.name, sub, color: t.color }, weight: 2 })
    }
    const countryName = (a3: string) => base.territories.get(a3)?.info.name ?? a3
    for (const f of base.cities.features) {
      const p = f.properties
      items.push({
        keys: [norm(p.name)],
        hit: {
          kind: 'city',
          label: p.name,
          sub: `${p.capital ? 'Capitale · ' : ''}${countryName(p.country)}${p.pop ? ` · ${formatPop(p.pop)}` : ''}`,
          coordinates: f.geometry.coordinates as [number, number],
          capital: p.capital === 1,
        },
        weight: p.capital ? 1.5 : 1 - p.rank / 20,
      })
    }
    return items
  }, [base, world])

  const results = useMemo(() => {
    const nq = norm(q)
    if (!nq) return []
    const scored: { hit: SearchHit; score: number }[] = []
    for (const it of index) {
      let best = 0
      for (const k of it.keys) {
        if (k === nq) best = Math.max(best, 3)
        else if (k.startsWith(nq)) best = Math.max(best, 2)
        else if (k.includes(nq)) best = Math.max(best, 1)
      }
      if (best) scored.push({ hit: it.hit, score: best * 10 + it.weight })
    }
    return scored.sort((a, b) => b.score - a.score).slice(0, 8).map((s) => s.hit)
  }, [q, index])

  const pick = (h: SearchHit) => {
    onPick(h)
    setQ('')
    setOpen(false)
    input.current?.blur()
  }

  return (
    <div className="search">
      <Icon name="search" size={16} className="search-icon" />
      <input
        ref={input}
        value={q}
        placeholder="Rechercher un pays, une ville…"
        onChange={(e) => {
          setQ(e.target.value)
          setOpen(true)
          setActive(0)
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') setActive((a) => Math.min(a + 1, results.length - 1))
          else if (e.key === 'ArrowUp') setActive((a) => Math.max(a - 1, 0))
          else if (e.key === 'Enter' && results[active]) pick(results[active])
          else if (e.key === 'Escape') (e.target as HTMLInputElement).blur()
        }}
        aria-label="Rechercher"
      />
      {open && q && (
        <ul className="search-results" role="listbox">
          {results.length === 0 && <li className="empty">Aucun résultat</li>}
          {results.map((h, i) => (
            <li
              key={`${h.kind}-${h.label}-${i}`}
              className={i === active ? 'active' : ''}
              onMouseDown={(e) => {
                e.preventDefault()
                pick(h)
              }}
              onMouseEnter={() => setActive(i)}
            >
              {h.kind === 'territory' ? (
                <span className="dot" style={{ background: h.color }} />
              ) : (
                <span className={`city-dot ${h.capital ? 'capital' : ''}`} />
              )}
              <span className="label">{h.label}</span>
              <span className="sub">{h.sub}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
