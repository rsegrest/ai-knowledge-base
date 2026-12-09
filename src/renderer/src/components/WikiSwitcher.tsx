import { useEffect, useRef, useState } from 'react'
import type { AppSettings } from '@shared/types'
import { wikiName } from '../lib/sessions'

interface Props {
  settings: AppSettings
  /** Switching is disabled while documents are being added. */
  locked: boolean
  onSwitch: (path: string) => Promise<void>
  onForget: (path: string) => Promise<void>
}

export default function WikiSwitcher({ settings, locked, onSwitch, onForget }: Props): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [exists, setExists] = useState<Record<string, boolean>>({})
  const [error, setError] = useState<string | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const current = settings.knowledgeBasePath ?? ''
  const recents = settings.recentKnowledgeBases.filter((p) => p !== current)

  useEffect(() => {
    if (!open) return
    window.api.foldersExist(recents).then((r) => setExists(Object.fromEntries(recents.map((p, i) => [p, r[i]]))))
    const close = (e: MouseEvent): void => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('mousedown', close)
    return () => window.removeEventListener('mousedown', close)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const go = async (path: string): Promise<void> => {
    setError(null)
    try {
      await onSwitch(path)
      setOpen(false)
    } catch (e) {
      if (String(e).includes('CANCELLED')) return
      setError(String((e as Error).message).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
    }
  }

  return (
    <div className="wiki-switcher" ref={box}>
      <button
        className="wiki-current"
        disabled={locked}
        title={locked ? 'Finish adding documents before switching wikis' : current}
        onClick={() => setOpen(!open)}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <span className="wiki-label">Wiki</span>
        <span className="wiki-name ellipsis">{wikiName(current)}</span>
        <span className="muted">▾</span>
      </button>
      {open && (
        <div className="wiki-menu" role="menu">
          <div className="wiki-item current" title={current}>
            <div className="ellipsis">✓ {wikiName(current)}</div>
            <div className="muted small ellipsis">{current}</div>
          </div>
          {recents.map((p) => (
            <div key={p} className={`wiki-item ${exists[p] === false ? 'missing' : ''}`} title={p} role="menuitem" onClick={() => exists[p] !== false && go(p)}>
              <div className="row">
                <div className="grow">
                  <div className="ellipsis">{wikiName(p)}</div>
                  <div className="muted small ellipsis">{exists[p] === false ? 'Folder not found' : p}</div>
                </div>
                <button
                  className="forget"
                  title="Remove from this list (the folder is not deleted)"
                  onClick={(e) => {
                    e.stopPropagation()
                    onForget(p)
                  }}
                >
                  ×
                </button>
              </div>
            </div>
          ))}
          <div
            className="wiki-item action"
            role="menuitem"
            onClick={async () => {
              const p = await window.api.chooseKnowledgeBase()
              if (p) await go(p)
            }}
          >
            Open or create another wiki…
          </div>
          {error && <div className="error small pad">{error}</div>}
        </div>
      )}
    </div>
  )
}
