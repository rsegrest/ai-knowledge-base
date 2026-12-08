import { useEffect, useState } from 'react'
import type { CatalogModel, ModelSuggestions } from '@shared/types'

function Row({ m }: { m: CatalogModel }): React.JSX.Element {
  return (
    <tr>
      <td>
        {m.name}
        {m.notes && <div className="muted small">{m.notes}</div>}
      </td>
      <td>{m.developer}</td>
      <td>{m.license}</td>
      <td>{m.sizeGb < 1 ? `${Math.round(m.sizeGb * 1000)} MB` : `${m.sizeGb} GB`}</td>
      <td>{m.ollama ? <code>ollama pull {m.ollama}</code> : <span className="muted small">see notes</span>}</td>
    </tr>
  )
}

function Table({ models }: { models: CatalogModel[] }): React.JSX.Element {
  return (
    <table className="usage-table">
      <thead>
        <tr>
          <th>Model</th>
          <th>Developer</th>
          <th>License</th>
          <th>Download</th>
          <th>Get it</th>
        </tr>
      </thead>
      <tbody>
        {models.map((m) => (
          <Row key={m.name} m={m} />
        ))}
      </tbody>
    </table>
  )
}

/** Suggests local models that fit this computer's memory, from the build's model catalog. */
export default function LocalModels({ onClose }: { onClose: () => void }): React.JSX.Element {
  const [data, setData] = useState<ModelSuggestions | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    window.api.suggestLocalModels().then(setData).catch((e) => setError(String(e.message ?? e)))
  }, [])
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-label="Models for this computer">
        <div className="modal-head">
          <h2>Models for this computer</h2>
          <button onClick={onClose}>Done</button>
        </div>
        {error && <p className="error">{error}</p>}
        {!data && !error && <p className="muted">Checking this computer’s memory and graphics…</p>}
        {data && (
          <>
            <p>
              {data.hardware.detail} Suggestions are for the <strong>{data.profile?.label ?? data.hardware.profileId}</strong> group ({data.profile?.memory}).
            </p>
            <p className="muted small">
              Sizes assume 4-bit versions. Run them with Ollama, LM Studio or llama.cpp, then add that program as a provider.
              {data.excludedOrigins.length > 0 && ` Models from developers, or built on base models, from ${data.excludedOrigins.join(', ')} are not listed.`}
            </p>
            <h3>Chat models</h3>
            {data.chat.length ? <Table models={data.chat} /> : <p className="muted">No chat models in the catalog fit this group.</p>}
            {data.supporting.length > 0 && (
              <>
                <h3>Search, speech and voice</h3>
                <Table models={data.supporting} />
              </>
            )}
          </>
        )}
      </div>
    </div>
  )
}
