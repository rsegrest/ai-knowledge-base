import type { AppInfo } from '@shared/types'

/** Short, stable fingerprint of the notice text, so a changed notice is shown again. */
export function noticeId(text: string): string {
  let h = 5381
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0
  return `n${(h >>> 0).toString(36)}`
}

export default function FirstRunNotice({ info, onAccept }: { info: AppInfo; onAccept: () => void }): React.JSX.Element {
  const text = info.flavor.firstRunNotice ?? ''
  const rules = info.flavor.rulesOfBehaviorUrl
  return (
    <div className="modal-backdrop">
      <div className="modal narrow" role="dialog" aria-label="Before you start">
        <h2>Before you start</h2>
        {text.split(/\n\s*\n/).map((p, i) => (
          <p key={i}>{p}</p>
        ))}
        {rules && (
          <p>
            <a href={rules} onClick={(e) => (e.preventDefault(), window.api.openAppLink(rules))}>
              Read the rules of behavior
            </a>
          </p>
        )}
        <div className="row end">
          <button className="primary" onClick={onAccept}>
            I understand
          </button>
        </div>
      </div>
    </div>
  )
}
