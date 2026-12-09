import { useEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import type { TerminalEvent } from '@shared/types'
import { wikiName } from '../lib/sessions'

interface Props {
  /** The open wiki; a new shell starts in this folder. */
  wiki: string | null
  dark: boolean
  onHide: () => void
}

const LIGHT = { background: '#ffffff', foreground: '#1d1d1f', cursor: '#2f5bd3', selectionBackground: '#c9d6f7' }
const DARK = { background: '#141517', foreground: '#e8e8ea', cursor: '#7c9cff', selectionBackground: '#33406a' }

/** One shell session in an xterm.js view. "Restart" starts a fresh shell in the current wiki. */
export default function TerminalPane({ wiki, dark, onHide }: Props): React.JSX.Element {
  const host = useRef<HTMLDivElement>(null)
  const term = useRef<Terminal | null>(null)
  const fit = useRef<FitAddon | null>(null)
  const sessionId = useRef<string | null>(null)
  const [run, setRun] = useState(0)
  const [state, setState] = useState<{ cwd: string; exited: number | null } | null>(null)
  const [error, setError] = useState<string | null>(null)

  // The xterm view lives as long as the pane.
  useEffect(() => {
    const t = new Terminal({
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, "DejaVu Sans Mono", monospace',
      fontSize: 13,
      cursorBlink: true,
      scrollback: 5000,
      allowProposedApi: false,
      theme: dark ? DARK : LIGHT
    })
    const f = new FitAddon()
    t.loadAddon(f)
    t.open(host.current!)
    term.current = t
    fit.current = f
    const input = t.onData((d) => sessionId.current && window.api.terminalWrite(sessionId.current, d))
    const size = t.onResize(({ cols, rows }) => sessionId.current && window.api.terminalResize(sessionId.current, cols, rows))
    const ro = new ResizeObserver(() => {
      // Skip while collapsed; a zero-size fit would shrink the shell to nothing.
      if (host.current && host.current.clientHeight > 20 && host.current.clientWidth > 40) f.fit()
    })
    ro.observe(host.current!)
    const off = window.api.onTerminalEvent((e: TerminalEvent) => {
      if (e.id !== sessionId.current) return
      if ('data' in e) t.write(e.data)
      else {
        t.write(`\r\n\x1b[90m[Shell ended with code ${e.exitCode}. Press Restart to open a new one.]\x1b[0m\r\n`)
        sessionId.current = null
        setState((s) => (s ? { ...s, exited: e.exitCode } : s))
      }
    })
    return () => {
      off()
      ro.disconnect()
      input.dispose()
      size.dispose()
      if (sessionId.current) window.api.terminalKill(sessionId.current)
      sessionId.current = null
      t.dispose()
    }
  }, [])

  useEffect(() => {
    if (term.current) term.current.options.theme = dark ? DARK : LIGHT
  }, [dark])

  // Start (or restart) a shell.
  useEffect(() => {
    const t = term.current!
    if (sessionId.current) window.api.terminalKill(sessionId.current)
    const id = crypto.randomUUID()
    sessionId.current = id
    setError(null)
    if (run > 0) t.reset()
    try {
      fit.current?.fit()
    } catch {
      /* not laid out yet */
    }
    window.api
      .terminalStart({ id, cols: t.cols, rows: t.rows })
      .then((r) => {
        if (sessionId.current === id) setState({ cwd: r.cwd, exited: null })
        t.focus()
      })
      .catch((e) => {
        if (sessionId.current === id) sessionId.current = null
        setError(String((e as Error).message).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
      })
    // A new shell is started only when the user asks; switching wikis doesn't kill a running one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run])

  const elsewhere = !!state && !!wiki && state.cwd !== wiki

  return (
    <div className="terminal-pane">
      <div className="terminal-bar">
        <span className="terminal-title">Terminal</span>
        <span className="muted small ellipsis grow" title={state?.cwd}>
          {state ? `${wikiName(state.cwd)}${state.exited !== null ? ' (ended)' : ''}` : 'starting…'}
        </span>
        {elsewhere && <span className="small notice-inline">Open wiki changed</span>}
        <button onClick={() => setRun((n) => n + 1)} title={wiki ? `New shell in ${wiki}` : 'New shell'}>
          {elsewhere ? `Restart in ${wikiName(wiki!)}` : 'Restart'}
        </button>
        <button onClick={() => term.current?.clear()}>Clear</button>
        <button className="icon" title="Hide terminal (Ctrl+`)" onClick={onHide}>
          ×
        </button>
      </div>
      {error && <div className="error small pad">{error}</div>}
      <div className="terminal-host" ref={host} />
    </div>
  )
}
