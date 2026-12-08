import { useEffect, useMemo, useState } from 'react'
import type { AppSettings, Contact, ContactsConfig } from '@shared/types'
import { contactLinks, parseSlackLink } from '@shared/contacts'

interface Props {
  config: ContactsConfig
  settings: AppSettings
  onClose: () => void
}

const FIELDS: Array<{ key: keyof Contact; label: string; placeholder?: string; channel?: string[] }> = [
  { key: 'name', label: 'Name' },
  { key: 'title', label: 'Job title' },
  { key: 'organization', label: 'Organization' },
  { key: 'email', label: 'Email (also used for Teams)', placeholder: 'name@example.org' },
  { key: 'phone', label: 'Phone', placeholder: '+1 555 0100', channel: ['jabber-call', 'phone'] },
  { key: 'sip', label: 'SIP address (Jabber calls)', placeholder: 'name@example.org', channel: ['jabber-call', 'jabber-im'] },
  { key: 'jabber', label: 'Jabber IM address', placeholder: 'name@example.org', channel: ['jabber-im'] },
  { key: 'telegram', label: 'Telegram username', channel: ['telegram'] },
  { key: 'discordId', label: 'Discord user id', channel: ['discord'] },
  { key: 'notes', label: 'Notes' }
]

function Editor({ contact, config, onSave, onDelete }: { contact: Contact; config: ContactsConfig; onSave: (c: Contact) => void; onDelete: () => void }): React.JSX.Element {
  const [draft, setDraft] = useState(contact)
  const [slack, setSlack] = useState('')
  const [slackError, setSlackError] = useState<string | null>(null)
  useEffect(() => setDraft(contact), [contact])
  const fields = FIELDS.filter((f) => !f.channel || f.channel.some((c) => config.channels.includes(c as never)))
  return (
    <div className="contact-editor">
      {fields.map((f) => (
        <label key={f.key}>
          {f.label}
          <input value={(draft[f.key] as string) ?? ''} placeholder={f.placeholder} onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value || undefined })} />
        </label>
      ))}
      {config.channels.includes('slack') && (
        <label>
          Slack (paste their profile link once)
          <div className="row">
            <input value={slack} placeholder="https://…slack.com/team/U0123ABCD" onChange={(e) => setSlack(e.target.value)} />
            <button
              disabled={!slack}
              onClick={() => {
                const p = parseSlackLink(slack)
                if (!p?.userId) return setSlackError('Couldn’t find a member id in that link. In Slack, open their profile, choose ⋮ then “Copy member ID” or “Copy link to profile”.')
                setSlackError(null)
                setDraft({ ...draft, slackUserId: p.userId, slackTeamId: p.teamId ?? draft.slackTeamId })
                setSlack('')
              }}
            >
              Use
            </button>
          </div>
          {draft.slackUserId && (
            <span className="muted small">
              Member {draft.slackUserId}
              {draft.slackTeamId || config.slackTeamId ? ` in ${draft.slackTeamId ?? config.slackTeamId}` : ' (workspace id still needed: paste a link that includes it)'}
            </span>
          )}
          {slackError && <span className="error small">{slackError}</span>}
        </label>
      )}
      <div className="row">
        <button className="primary" onClick={() => onSave(draft)} disabled={!draft.name?.trim()}>
          Save
        </button>
        <button className="danger" onClick={onDelete}>
          Delete
        </button>
      </div>
    </div>
  )
}

export default function ContactsPanel({ config, settings, onClose }: Props): React.JSX.Element {
  const [list, setList] = useState<Contact[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    window.api.listContacts().then(setList)
  }, [])

  const save = async (next: Contact[]): Promise<void> => setList(await window.api.saveContacts(next))
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return [...list]
      .filter((c) => !q || [c.name, c.email, c.organization, c.title].some((v) => v?.toLowerCase().includes(q)))
      .sort((a, b) => a.name.localeCompare(b.name))
  }, [list, query])
  const current = list.find((c) => c.id === selected)

  const open = async (url: string): Promise<void> => {
    try {
      await window.api.openContactLink(url)
    } catch (e) {
      setStatus({ ok: false, text: String((e as Error).message).replace(/^Error invoking remote method '[^']+': (Error: )?/, '') })
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-label="Contacts">
        <div className="modal-head">
          <h2>Contacts</h2>
          <button onClick={onClose}>Done</button>
        </div>
        <p className="muted small">Kept on this computer only. Buttons open your installed apps (Teams, email and so on); nothing is sent from here.</p>
        <div className="provider-layout">
          <div className="provider-list">
            <input placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} />
            <div className="row">
              <button
                onClick={async () => {
                  const c: Contact = { id: crypto.randomUUID(), name: 'New contact' }
                  await save([...list, c])
                  setSelected(c.id)
                }}
              >
                + New
              </button>
              <button
                title="CSV (e.g. an Outlook export) or vCard (.vcf)"
                onClick={async () => {
                  const r = await window.api.importContacts()
                  setList(r.list)
                  setStatus({ ok: true, text: `Imported ${r.added} new contact${r.added === 1 ? '' : 's'}.` })
                }}
              >
                Import…
              </button>
            </div>
            <div className="contact-list">
              {shown.map((c) => (
                <div key={c.id} className={`provider-item ${c.id === selected ? 'selected' : ''}`} onClick={() => setSelected(c.id)}>
                  <div className="grow">
                    <div className="ellipsis">{c.name}</div>
                    <div className="muted small ellipsis">{c.title ?? c.email ?? ''}</div>
                  </div>
                </div>
              ))}
              {shown.length === 0 && <p className="muted small">No contacts yet.</p>}
            </div>
          </div>
          <div className="grow">
            {current ? (
              <>
                <div className="contact-actions">
                  {contactLinks(current, config, settings.mailHandler).map((l) => (
                    <button key={l.channel} onClick={() => open(l.url)} title={l.url}>
                      {l.label}
                    </button>
                  ))}
                </div>
                <Editor
                  key={current.id}
                  contact={current}
                  config={config}
                  onSave={async (c) => {
                    await save(list.map((x) => (x.id === c.id ? c : x)))
                    setStatus({ ok: true, text: 'Saved.' })
                  }}
                  onDelete={async () => {
                    await save(list.filter((x) => x.id !== current.id))
                    setSelected(null)
                  }}
                />
              </>
            ) : (
              <p className="muted">Pick a contact, add one, or import a CSV or vCard file.</p>
            )}
          </div>
        </div>
        {status && <div className={status.ok ? 'ok' : 'error'}>{status.text}</div>}
      </div>
    </div>
  )
}
