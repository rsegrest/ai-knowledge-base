import { useEffect, useState } from 'react'
import type { UsageStats, UsageSummary } from '@shared/types'

interface Props {
  onClose: () => void
}

const fmt = (n: number | undefined): string => (n === undefined ? '—' : n.toLocaleString())

function monthRange(offset: number): { from: number; to: number; label: string } {
  const now = new Date()
  const start = new Date(now.getFullYear(), now.getMonth() + offset, 1)
  const end = new Date(now.getFullYear(), now.getMonth() + offset + 1, 1)
  return { from: start.getTime(), to: end.getTime(), label: start.toLocaleString(undefined, { month: 'long', year: 'numeric' }) }
}

function ProviderLine({ stats }: { stats: UsageStats }): React.JSX.Element {
  const unit = stats.unit === 'provider-tokens' ? 'provider tokens' : stats.unit === 'usd' ? 'USD' : 'tokens'
  return (
    <div>
      <strong>{fmt(stats.total)}</strong> {unit}
      {stats.inputTokens !== undefined && ` (${fmt(stats.inputTokens)} in, ${fmt(stats.outputTokens)} out)`}
      {stats.spendUsd !== undefined && ` · $${stats.spendUsd.toFixed(2)}`}
      <div className="muted small">
        {stats.period}
        {stats.note ? ` · ${stats.note}` : ''}
      </div>
    </div>
  )
}

export default function UsagePanel({ onClose }: Props): React.JSX.Element {
  const [offset, setOffset] = useState(0)
  const [data, setData] = useState<UsageSummary | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const range = monthRange(offset)

  useEffect(() => {
    let live = true
    setData(null)
    setError(null)
    window.api
      .usageSummary({ from: range.from, to: range.to })
      .then((d) => live && setData(d))
      .catch((e) => live && setError(String(e.message ?? e)))
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offset])

  const maxDay = Math.max(1, ...(data?.daily ?? []).map((d) => d.inputTokens + d.outputTokens))

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-label="Usage">
        <div className="modal-head">
          <h2>Usage</h2>
          <button onClick={onClose}>Done</button>
        </div>
        <div className="row">
          <button onClick={() => setOffset(offset - 1)}>‹</button>
          <strong>{range.label}</strong>
          <button onClick={() => setOffset(offset + 1)} disabled={offset >= 0}>
            ›
          </button>
          <span className="grow" />
          <button
            onClick={async () => {
              const p = await window.api.exportUsageCsv({ from: range.from, to: range.to })
              if (p) setStatus({ ok: true, text: `Saved ${p}` })
            }}
          >
            Export CSV…
          </button>
        </div>
        {error && <p className="error">{error}</p>}
        {!data && !error && <p className="muted">Loading…</p>}
        {data && (
          <>
            <section>
              <h3>From this app</h3>
              <p className="muted small">
                Counted on this computer for every request (metadata only, never the text). When a provider doesn’t report token counts, the app
                estimates them; those rows are marked.
              </p>
              <p>
                <strong>{fmt(data.totals.inputTokens + data.totals.outputTokens)}</strong> tokens in {fmt(data.totals.requests)} requests (
                {fmt(data.totals.inputTokens)} in, {fmt(data.totals.outputTokens)} out)
              </p>
              {data.byModel.length > 0 && (
                <table className="usage-table">
                  <thead>
                    <tr>
                      <th>Provider</th>
                      <th>Model</th>
                      <th>Requests</th>
                      <th>In</th>
                      <th>Out</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.byModel.map((m) => (
                      <tr key={`${m.providerLabel}/${m.model}`}>
                        <td>{m.providerLabel}</td>
                        <td>
                          <code>{m.model}</code>
                        </td>
                        <td>
                          {fmt(m.requests)}
                          {m.estimated > 0 && <span className="muted small"> ({m.estimated} estimated)</span>}
                        </td>
                        <td>{fmt(m.inputTokens)}</td>
                        <td>{fmt(m.outputTokens)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {data.daily.length > 0 && (
                <div className="bars" aria-label="Tokens per day">
                  {data.daily.map((d) => (
                    <div key={d.day} className="bar" title={`${d.day}: ${fmt(d.inputTokens + d.outputTokens)} tokens`}>
                      <div style={{ height: `${((d.inputTokens + d.outputTokens) / maxDay) * 100}%` }} />
                      <span>{Number(d.day.slice(8))}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>
            {data.provider.length > 0 && (
              <section>
                <h3>Reported by the provider</h3>
                <p className="muted small">Includes use outside this app (for example the provider’s web chat). Refreshed at most every 15 minutes.</p>
                {data.provider.map((p) => (
                  <div key={p.providerId} className="provider-usage">
                    <div>{p.providerLabel}</div>
                    {p.stats ? <ProviderLine stats={p.stats} /> : <div className="error small">{p.error}</div>}
                  </div>
                ))}
              </section>
            )}
          </>
        )}
        <section>
          <h3>Measure the current model</h3>
          <p className="muted small">Sends one fixed, one-line request and records what it cost. Runs at most once a day per model.</p>
          <button
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              const r = await window.api.probeUsage().catch((e) => ({ ok: false, message: String(e.message ?? e) }))
              setStatus({ ok: r.ok, text: r.message })
              setBusy(false)
            }}
          >
            {busy ? 'Measuring…' : 'Measure'}
          </button>
        </section>
        {status && <div className={status.ok ? 'ok' : 'error'}>{status.text}</div>}
      </div>
    </div>
  )
}
