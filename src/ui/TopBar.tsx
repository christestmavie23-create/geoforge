import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { SaveStatus } from '../core/useProject'
import { Icon } from './Icon'

interface Props {
  name: string
  onRename(n: string): void
  search: ReactNode
  canUndo: boolean
  canRedo: boolean
  undoLabel?: string
  redoLabel?: string
  onUndo(): void
  onRedo(): void
  status: SaveStatus
  onSave(): void
  onExport(): void
  onImport(file: File): void
  onExportImage(): void
  onReset(): void
}

const STATUS: Record<SaveStatus, string> = {
  loading: 'Chargement…',
  saved: 'Enregistré',
  pending: 'Modifié',
  saving: 'Enregistrement…',
  error: 'Échec de sauvegarde',
}

export function TopBar(p: Props) {
  const [menu, setMenu] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const [name, setName] = useState(p.name)
  useEffect(() => setName(p.name), [p.name])

  useEffect(() => {
    if (!menu) return
    const close = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenu(false)
    }
    window.addEventListener('mousedown', close)
    return () => window.removeEventListener('mousedown', close)
  }, [menu])

  return (
    <header className="topbar">
      <div className="brand">
        <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" width={30} height={30} />
        <span className="brand-name">
          Geo<b>Forge</b>
        </span>
      </div>
      <input
        className="project-name"
        value={name}
        maxLength={60}
        onChange={(e) => setName(e.target.value)}
        onBlur={() => (name.trim() ? p.onRename(name.trim()) : setName(p.name))}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        aria-label="Nom du projet"
        title="Nom du projet"
      />
      <div className="topbar-center">{p.search}</div>
      <div className="topbar-actions">
        <button className="icon-btn" disabled={!p.canUndo} onClick={p.onUndo} title={p.undoLabel ? `Annuler : ${p.undoLabel} (Ctrl+Z)` : 'Annuler (Ctrl+Z)'} aria-label="Annuler">
          <Icon name="undo" />
        </button>
        <button className="icon-btn" disabled={!p.canRedo} onClick={p.onRedo} title={p.redoLabel ? `Rétablir : ${p.redoLabel} (Ctrl+Maj+Z)` : 'Rétablir (Ctrl+Maj+Z)'} aria-label="Rétablir">
          <Icon name="redo" />
        </button>
        <button className={`save-btn ${p.status}`} onClick={p.onSave} title="Enregistrer dans ce navigateur (Ctrl+S)">
          <Icon name={p.status === 'saved' ? 'check' : p.status === 'error' ? 'warning' : 'save'} size={16} />
          <span>{STATUS[p.status]}</span>
        </button>
        <div className="menu-wrap" ref={menuRef}>
          <button className="icon-btn" onClick={() => setMenu((m) => !m)} aria-label="Menu du projet" aria-expanded={menu}>
            <Icon name="menu" />
          </button>
          {menu && (
            <div className="menu" role="menu">
              <button role="menuitem" onClick={() => (setMenu(false), p.onExport())}>
                <Icon name="download" size={16} /> Exporter le projet (.json)
              </button>
              <button role="menuitem" onClick={() => (setMenu(false), file.current?.click())}>
                <Icon name="upload" size={16} /> Importer un projet…
              </button>
              <button role="menuitem" onClick={() => (setMenu(false), p.onExportImage())}>
                <Icon name="image" size={16} /> Exporter l'image (.png)
              </button>
              <hr />
              <button role="menuitem" className="danger" onClick={() => (setMenu(false), p.onReset())}>
                <Icon name="reset" size={16} /> Revenir à la carte d'origine
              </button>
            </div>
          )}
        </div>
        <input
          ref={file}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) p.onImport(f)
            e.target.value = ''
          }}
        />
      </div>
    </header>
  )
}
