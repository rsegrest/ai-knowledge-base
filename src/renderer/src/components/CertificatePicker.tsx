import { useEffect, useState } from 'react'
import type { CertificateRequest } from '@shared/types'

/**
 * Shown when a site asks for a client certificate (for example a smartcard-protected page).
 * Only certificate details are shown; the PIN prompt, if any, comes from the operating system.
 */
export default function CertificatePicker(): React.JSX.Element | null {
  const [queue, setQueue] = useState<CertificateRequest[]>([])
  const [choice, setChoice] = useState<string | null>(null)
  const [remember, setRemember] = useState(true)
  useEffect(() => window.api.onCertificateRequest((r) => setQueue((q) => [...q, r])), [])
  const current = queue[0]
  useEffect(() => setChoice(current?.certificates[0]?.fingerprint ?? null), [current])
  if (!current) return null
  const finish = async (fingerprint: string | null): Promise<void> => {
    await window.api.chooseCertificate(current.requestId, fingerprint, remember)
    setQueue((q) => q.slice(1))
  }
  return (
    <div className="modal-backdrop">
      <div className="modal narrow" role="dialog" aria-label="Choose a certificate">
        <h2>Choose a certificate</h2>
        <p>
          <strong>{current.host}</strong> asks for a certificate. On a smartcard, pick the one for authentication, not signing or encryption.
        </p>
        <div className="cert-list">
          {current.certificates.map((c) => (
            <label key={c.fingerprint} className="cert">
              <input type="radio" name="cert" checked={choice === c.fingerprint} onChange={() => setChoice(c.fingerprint)} />
              <div>
                <div>{c.subject}</div>
                <div className="muted small">
                  Issued by {c.issuer} · expires {c.validTo}
                </div>
                <div className="small">{c.keyUsage.length ? c.keyUsage.join(', ') : 'Key usage not stated'}</div>
              </div>
            </label>
          ))}
        </div>
        <label className="inline">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Remember for {current.host}
        </label>
        <div className="row end">
          <button onClick={() => finish(null)}>Cancel</button>
          <button className="primary" disabled={!choice} onClick={() => finish(choice)}>
            Continue
          </button>
        </div>
      </div>
    </div>
  )
}
