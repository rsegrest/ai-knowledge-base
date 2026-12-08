import { useEffect, useState } from 'react'
import CodeMirror from '@uiw/react-codemirror'
import { markdown } from '@codemirror/lang-markdown'
import { EditorView } from '@codemirror/view'
import Markdown from './Markdown'
import { dirOf, fileUrl, viewKind } from '../lib/paths'

interface Props {
  tabs: string[]
  active: string | null
  onSelect: (path: string) => void
  onClose: (path: string) => void
  onOpen: (path: string) => void
  dark: boolean
}

function Viewer({ path, onOpen, dark }: { path: string; onOpen: (p: string) => void; dark: boolean }): React.JSX.Element {
  const kind = viewKind(path)
  const [text, setText] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const readOnly = path.startsWith('raw/') || path === 'wiki/index.md'

  useEffect(() => {
    setEditing(false)
    setError(null)
    if (kind !== 'markdown' && kind !== 'text') return
    let live = true
    const load = (): void => {
      window.api
        .readFile(path)
        .then((t) => live && setText(t))
        .catch((e) => live && setError(String(e.message ?? e)))
    }
    load()
    const off = window.api.onKbChanged(load)
    return () => {
      live = false
      off()
    }
  }, [path, kind])

  const save = async (): Promise<void> => {
    await window.api.writeFile(path, draft)
    setText(draft)
    setEditing(false)
  }

  const toolbar = (
    <div className="doc-toolbar">
      <span className="doc-path" title={path}>
        {path}
      </span>
      {(kind === 'markdown' || kind === 'text') && !readOnly && !editing && (
        <button
          onClick={() => {
            setDraft(text ?? '')
            setEditing(true)
          }}
        >
          Edit
        </button>
      )}
      {editing && (
        <>
          <button className="primary" onClick={save}>
            Save
          </button>
          <button onClick={() => setEditing(false)}>Cancel</button>
        </>
      )}
      <button onClick={() => window.api.openExternal(path)} title="Open with the app your computer uses for this file type">
        Open in app
      </button>
      <button onClick={() => window.api.reveal(path)}>Show in folder</button>
    </div>
  )

  if (error) return <>{toolbar}<div className="error pad">{error}</div></>

  let body: React.JSX.Element
  if (kind === 'image') body = <div className="image-view"><img src={fileUrl(path)} alt={path} /></div>
  else if (kind === 'pdf' || kind === 'html') body = <iframe className="frame-view" src={fileUrl(path)} title={path} sandbox={kind === 'html' ? '' : undefined} />
  else if (kind === 'external')
    body = (
      <div className="pad muted">
        <p>This file type opens in another program.</p>
        <button className="primary" onClick={() => window.api.openExternal(path)}>
          Open {path.split('/').pop()}
        </button>
      </div>
    )
  else if (text === null) body = <div className="pad muted">Loading…</div>
  else if (editing)
    body = (
      <CodeMirror
        className="editor"
        value={draft}
        height="100%"
        theme={dark ? 'dark' : 'light'}
        extensions={kind === 'markdown' ? [markdown(), EditorView.lineWrapping] : [EditorView.lineWrapping]}
        onChange={setDraft}
      />
    )
  else if (kind === 'markdown') body = <div className="doc-scroll"><Markdown text={text} base={dirOf(path)} onOpen={onOpen} /></div>
  else body = <CodeMirror className="editor" value={text} height="100%" editable={false} theme={dark ? 'dark' : 'light'} />

  return (
    <>
      {toolbar}
      <div className="doc-body">{body}</div>
    </>
  )
}

export default function DocumentPane({ tabs, active, onSelect, onClose, onOpen, dark }: Props): React.JSX.Element {
  if (!tabs.length || !active)
    return <div className="pad muted">Click a file or a cited source to open it here.</div>
  return (
    <div className="doc-pane">
      <div className="tabs">
        {tabs.map((t) => (
          <div key={t} className={`tab ${t === active ? 'active' : ''}`} onClick={() => onSelect(t)} title={t}>
            <span>{t.split('/').pop()}</span>
            <button
              className="tab-close"
              aria-label="Close tab"
              onClick={(e) => {
                e.stopPropagation()
                onClose(t)
              }}
            >
              ×
            </button>
          </div>
        ))}
      </div>
      <Viewer key={active} path={active} onOpen={onOpen} dark={dark} />
    </div>
  )
}
