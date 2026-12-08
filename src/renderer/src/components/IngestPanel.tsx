import { useEffect, useState } from 'react'
import type { IngestEvent } from '@shared/types'
import { wikiName } from '../lib/sessions'

interface Props {
  /** The wiki these documents go into, shown to the user and checked again by the main process. */
  root: string
  paths: string[]
  onClose: () => void
  onOpen: (path: string) => void
}

type Row = { name: string; stage: string; detail?: string }

const STAGE_TEXT: Record<string, string> = {
  copying: 'Copying',
  reading: 'Reading',
  writing: 'Writing wiki pages',
  done: 'Done',
  skipped: 'Skipped'
}

export default function IngestPanel({ root, paths, onClose, onOpen }: Props): React.JSX.Element {
  const [note, setNote] = useState('')
  const [phase, setPhase] = useState<'confirm' | 'running' | 'finished'>('confirm')
  const [rows, setRows] = useState<Row[]>([])
  const [result, setResult] = useState<{ pages: string[]; errors: string[] } | null>(null)

  useEffect(
    () =>
      window.api.onIngestEvent((e: IngestEvent) => {
        if (e.type === 'start') setRows(Array.from({ length: e.total }, () => ({ name: '', stage: 'waiting' })))
        else if (e.type === 'file')
          setRows((r) => {
            const next = [...r]
            next[e.index] = { name: e.name, stage: e.stage, detail: e.detail }
            return next
          })
        else {
          setResult({ pages: e.pagesWritten, errors: e.errors })
          setPhase('finished')
        }
      }),
    []
  )

  const start = (): void => {
    setPhase('running')
    window.api.startIngest({ root, paths, note: note.trim() || undefined })
  }

  const done = rows.filter((r) => r.stage === 'done' || r.stage === 'skipped').length

  return (
    <div className="modal-backdrop">
      <div className="modal narrow" role="dialog" aria-label="Add to knowledge base">
        <div className="modal-head">
          <h2>Add to knowledge base</h2>
          {phase !== 'running' && <button onClick={onClose}>{phase === 'finished' ? 'Close' : 'Cancel'}</button>}
        </div>
        <div className="ingest-target" title={root}>
          Adding to the <strong>{wikiName(root)}</strong> wiki <span className="muted small">({root})</span>
        </div>
        {phase === 'confirm' && (
          <>
            <p>
              {paths.length} item{paths.length === 1 ? '' : 's'} will be copied into <code>raw/</code>, and the AI will write or
              update wiki pages from them. Your originals are not changed.
            </p>
            <ul className="path-list">
              {paths.slice(0, 8).map((p) => (
                <li key={p}>{p}</li>
              ))}
              {paths.length > 8 && <li className="muted">and {paths.length - 8} more</li>}
            </ul>
            <label>
              Anything the AI should focus on? (optional)
              <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. capture the test procedures and who owns them" />
            </label>
            <div className="row end">
              <button className="primary" onClick={start} autoFocus>
                Add
              </button>
            </div>
          </>
        )}
        {phase !== 'confirm' && (
          <>
            {phase === 'running' && (
              <div className="row">
                <progress max={rows.length || 1} value={done} className="grow" />
                <button onClick={() => window.api.stopIngest()}>Stop</button>
              </div>
            )}
            <ul className="ingest-rows">
              {rows.map((r, i) => (
                <li key={i} className={r.stage}>
                  <span className="grow">{r.name || '…'}</span>
                  <span className="muted">{STAGE_TEXT[r.stage] ?? 'Waiting'}</span>
                  {r.detail && <div className="small muted">{r.detail}</div>}
                </li>
              ))}
            </ul>
            {result && (
              <div>
                <p>
                  {result.pages.length
                    ? `Wrote or updated ${result.pages.length} wiki page${result.pages.length === 1 ? '' : 's'}.`
                    : 'No wiki pages were written.'}
                </p>
                <div className="sources">
                  {result.pages.map((p) => (
                    <button key={p} className="chip" onClick={() => onOpen(p)}>
                      {p.replace(/^wiki\//, '')}
                    </button>
                  ))}
                </div>
                {result.errors.map((e) => (
                  <div key={e} className="error small">
                    {e}
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
