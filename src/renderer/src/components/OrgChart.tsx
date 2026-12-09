import { useEffect, useMemo, useState } from 'react'
import type { AppSettings, ContactsConfig, OrgChartData, OrgMember, OrgPerson, OrgUnit } from '@shared/types'
import { contactLinks } from '@shared/contacts'

interface Props {
  config: ContactsConfig
  settings: AppSettings
  /** Opens a wiki page in the document pane. */
  onOpen: (path: string) => void
  onClose: () => void
}

/** Markup copied from wiki tables (bold, italics, stars) is noise on a card. */
const plain = (s: string | undefined): string =>
  (s ?? '')
    .replace(/\s*See \[[^\]]*\]\(#[^)]*\)\.?/g, '') // in-page pointers ("See [Source conflicts](#...)") mean nothing on a card
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, t: string, l?: string) => l ?? t.split('/').pop()!)
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\*+/g, '')
    .replace(/[★☆]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
/** A role line for a person tile: the role up to its first note in parentheses or after a semicolon. */
const shortRole = (s: string | undefined): string => plain(s).replace(/\s*\(.*$/, '').replace(/;.*$/, '').trim()
const cleanError = (e: unknown): string => String((e as Error).message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

interface Card {
  name: string
  person: OrgPerson | null
  entries: Array<{ unit: OrgUnit; member: OrgMember }>
}

export default function OrgChart({ config, settings, onOpen, onClose }: Props): React.JSX.Element {
  const [data, setData] = useState<OrgChartData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [query, setQuery] = useState('')
  const [card, setCard] = useState<Card | null>(null)
  const [status, setStatus] = useState<string | null>(null)

  useEffect(() => {
    window.api
      .orgChart()
      .then((d) => {
        setData(d)
        const tops = d.units.filter((u) => !u.parent)
        setOpen(new Set(tops.map((u) => u.slug)))
        setSelected(tops[0]?.slug ?? null)
      })
      .catch((e) => setError(cleanError(e)))
  }, [])

  const units = useMemo(() => new Map((data?.units ?? []).map((u) => [u.slug, u])), [data])
  const people = useMemo(() => new Map((data?.people ?? []).map((p) => [p.path, p])), [data])
  const children = (slug: string | null): OrgUnit[] => (data?.units ?? []).filter((u) => u.parent === slug)
  const unit = selected ? units.get(selected) : undefined

  const showCard = (name: string, personPath: string | null): void => {
    const person = personPath ? (people.get(personPath) ?? null) : null
    const entries: Card['entries'] = []
    for (const u of data?.units ?? [])
      for (const m of u.members) if ((person && m.person === person.path) || (!person && !m.person && m.name === name)) entries.push({ unit: u, member: m })
    setCard({ name: person?.name ?? name, person, entries })
  }

  // Search across every unit's members and every person page.
  const hits = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q || !data) return []
    const out = new Map<string, { name: string; person: string | null; where: string; unit: string | null }>()
    for (const u of data.units)
      for (const m of u.members) {
        if (m.vacant) continue
        const hay = `${m.name} ${m.role ?? ''} ${m.team ?? ''} ${m.email ?? ''}`.toLowerCase()
        if (!hay.includes(q)) continue
        const key = m.person ?? `${m.name}|${u.slug}`
        if (!out.has(key)) out.set(key, { name: m.person ? (people.get(m.person)?.name ?? m.name) : m.name, person: m.person, where: `${shortRole(m.role)} · ${u.code ?? u.title}`, unit: u.slug })
      }
    for (const p of data.people)
      if (!out.has(p.path) && `${p.name} ${p.jobTitle ?? ''} ${p.email ?? ''}`.toLowerCase().includes(q)) out.set(p.path, { name: p.name, person: p.path, where: shortRole(p.jobTitle), unit: p.org })
    return [...out.values()].slice(0, 40)
  }, [query, data, people])

  const open_ = async (url: string): Promise<void> => {
    try {
      await window.api.openContactLink(url)
    } catch (e) {
      setStatus(cleanError(e))
    }
  }

  const tree = (parent: string | null, depth = 0): React.JSX.Element[] =>
    children(parent).map((u) => {
      const kids = children(u.slug)
      const isOpen = open.has(u.slug)
      return (
        <div key={u.slug}>
          <div className={`org-node ${u.slug === selected ? 'selected' : ''}`} style={{ paddingLeft: 6 + depth * 14 }}>
            <button
              className="org-twist"
              disabled={!kids.length}
              aria-label={isOpen ? 'Collapse' : 'Expand'}
              onClick={() => setOpen((s) => (s.has(u.slug) ? new Set([...s].filter((x) => x !== u.slug)) : new Set([...s, u.slug])))}
            >
              {kids.length ? (isOpen ? '▾' : '▸') : ''}
            </button>
            <span className="grow org-node-label" title={u.title} onClick={() => setSelected(u.slug)}>
              {u.title}
            </span>
          </div>
          {isOpen && tree(u.slug, depth + 1)}
        </div>
      )
    })

  const leaders = unit?.members.filter((m) => m.leader) ?? []
  const teamNames = unit ? [...new Set([...unit.teams.map((t) => t.name), ...unit.members.map((m) => m.team).filter((t): t is string => !!t)])] : []
  const unteamed = unit?.members.filter((m) => !m.leader && !m.team) ?? []

  const isSelected = (m: OrgMember): boolean => !!card && (card.person ? m.person === card.person.path : !m.person && plain(m.name) === plain(card.name))
  const Person = ({ m }: { m: OrgMember }): React.JSX.Element => {
    const p = m.person ? people.get(m.person) : undefined
    return (
      <button
        className={`org-person ${m.vacant ? 'vacant' : ''} ${p ? 'has-page' : ''} ${isSelected(m) ? 'selected' : ''}`}
        disabled={m.vacant}
        onClick={() => showCard(m.name, m.person)}
        title={[m.nameAsShown && plain(m.nameAsShown), m.role && plain(m.role), p ? 'Has a person page' : 'On the org chart only'].filter(Boolean).join('\n')}
      >
        <span className="org-person-name">{m.vacant ? 'Vacant' : p ? p.name : plain(m.name)}</span>
        {m.role && <span className="org-person-role">{shortRole(m.role)}</span>}
      </button>
    )
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal wide" role="dialog" aria-label="Org chart">
        <div className="modal-head">
          <h2>Org chart</h2>
          <button onClick={onClose}>Done</button>
        </div>
        {error && <p className="error">{error}</p>}
        {!data && !error && <p className="muted">Reading the wiki…</p>}
        {data && data.units.length === 0 && (
          <p className="muted">
            This wiki has no org unit pages yet. An org chart is drawn from pages whose front matter has <code>kind: org-unit</code> (with <code>parent</code> and{' '}
            <code>members</code>) and <code>kind: person</code>. The format is described in the default SCHEMA.md.
          </p>
        )}
        {data && data.units.length > 0 && (
          <div className="org-layout">
            <div className="org-tree">
              <input placeholder="Search people" value={query} onChange={(e) => setQuery(e.target.value)} />
              <p className="muted small org-legend">
                <span className="org-legend-swatch" /> has a person page (someone you work with)
                <br />
                {data.units.length} organizations · {data.people.length} person pages
              </p>
              {query.trim() ? (
                <div className="org-hits">
                  {hits.map((h) => (
                    <button
                      key={h.person ?? h.name + h.where}
                      className={`org-hit ${h.person ? 'has-page' : ''}`}
                      onClick={() => {
                        // Show the person's org in the middle, with their card beside it.
                        if (h.unit) {
                          setSelected(h.unit)
                          let p = units.get(h.unit)?.parent ?? null
                          const up: string[] = []
                          while (p) {
                            up.push(p)
                            p = units.get(p)?.parent ?? null
                          }
                          setOpen((s) => new Set([...s, ...up]))
                        }
                        showCard(h.name, h.person)
                      }}
                    >
                      <span>{plain(h.name)}</span>
                      <span className="muted small">{h.where}</span>
                    </button>
                  ))}
                  {hits.length === 0 && <p className="muted small">Nobody matches.</p>}
                </div>
              ) : (
                tree(null)
              )}
              {data.errors.length > 0 && (
                <details className="small">
                  <summary className="error">{data.errors.length} page(s) couldn’t be read</summary>
                  {data.errors.map((e) => (
                    <div key={e.path}>
                      <a href="#" onClick={(ev) => (ev.preventDefault(), onOpen(e.path))}>
                        {e.path}
                      </a>
                      : {e.message}
                    </div>
                  ))}
                </details>
              )}
            </div>
            <div className="org-main">
              {unit && (
                <>
                  <div className="org-unit-head">
                    <div>
                      <h3>{unit.title}</h3>
                      <div className="org-unit-meta">
                        {[unit.parent && `Part of ${units.get(unit.parent)?.title}`, unit.division, unit.successor && `2027: ${unit.successor}`].filter(Boolean).join(' · ')}
                      </div>
                    </div>
                    <button className="nowrap" onClick={() => onOpen(unit.path)}>
                      Open page
                    </button>
                  </div>
                  {unit.contested && <div className="notice external small org-unit-flag">Sources disagree about some entries; the page lists both versions.</div>}
                  {leaders.length > 0 && (
                    <section className="org-team">
                      <h4>Leadership</h4>
                      <div className="org-people">
                        {leaders.map((m, i) => (
                          <Person key={`l${i}`} m={m} />
                        ))}
                      </div>
                    </section>
                  )}
                  {children(unit.slug).length > 0 && (
                    <section className="org-team">
                    <h4>Organizations under it</h4>
                    <div className="org-subunits">
                      {children(unit.slug).map((c) => (
                        <button
                          key={c.slug}
                          className="org-subunit"
                          onClick={() => {
                            setSelected(c.slug)
                            setOpen((s) => new Set([...s, unit.slug]))
                          }}
                        >
                          <strong>{c.title}</strong>
                          <span className="org-person-role">
                            {c.members
                              .filter((m) => m.leader && !m.vacant)
                              .map((m) => shortRole(m.name))
                              .slice(0, 2)
                              .join(', ')}
                          </span>
                        </button>
                      ))}
                    </div>
                    </section>
                  )}
                  {teamNames.map((t) => {
                    const team = unit.teams.find((x) => x.name === t)
                    const members = unit.members.filter((m) => m.team === t)
                    return (
                      <section key={t} className="org-team">
                        <h4>
                          {t} {team?.note && <span className="muted small">· {plain(team.note)}</span>}
                        </h4>
                        <div className="org-people">
                          {members.map((m, i) => (
                            <Person key={i} m={m} />
                          ))}
                        </div>
                      </section>
                    )
                  })}
                  {unteamed.length > 0 && (
                    <section className="org-team">
                      <h4>{teamNames.length ? 'Not on a team' : 'People'}</h4>
                      <div className="org-people">
                        {unteamed.map((m, i) => (
                          <Person key={i} m={m} />
                        ))}
                      </div>
                    </section>
                  )}
                </>
              )}
            </div>
            {card && (
              <aside className="org-card" aria-label={`Contact card for ${card.name}`}>
                <div className="row">
                  <h3 className="grow">{plain(card.name)}</h3>
                  <button title="Close this card" onClick={() => setCard(null)}>
                    Close
                  </button>
                </div>
                {card.person?.contested && <p className="notice external small">Sources disagree about this person; the page lists both versions.</p>}
                {card.person?.jobTitle && <p className="org-card-text">{plain(card.person.jobTitle)}</p>}
                {card.entries.length > 0 && <h4>On the org chart</h4>}
                {card.entries.map(({ unit: u, member: m }, i) => (
                  <div key={i} className="org-card-entry">
                    <a href="#" onClick={(e) => (e.preventDefault(), setSelected(u.slug), setCard(card))}>
                      {u.title}
                    </a>
                    <div>
                      {m.team ? `${m.team} · ` : ''}
                      {plain(m.role)}
                    </div>
                    {m.source && <div className="org-person-role">{m.source}</div>}
                  </div>
                ))}
                {(() => {
                  const first = card.entries.find((e) => e.member.email || e.member.phone)?.member
                  const email = card.person?.email ?? first?.email
                  const phone = card.person?.phone ?? first?.phone
                  const links = contactLinks(
                    { id: card.name, name: card.name, email: email && /@/.test(email) ? email : undefined, phone: phone && /\d{3}/.test(phone) ? phone : undefined },
                    config,
                    settings.mailHandler
                  )
                  return (
                    <>
                      {(email || phone || first?.mobile || card.person?.office || card.person?.employer) && <h4>Contact</h4>}
                      <dl>
                        {email && (
                          <>
                            <dt>Email</dt>
                            <dd>{email}</dd>
                          </>
                        )}
                        {phone && (
                          <>
                            <dt>Phone</dt>
                            <dd>{plain(phone)}</dd>
                          </>
                        )}
                        {first?.mobile && (
                          <>
                            <dt>Mobile</dt>
                            <dd>{first.mobile}</dd>
                          </>
                        )}
                        {card.person?.office && (
                          <>
                            <dt>Office</dt>
                            <dd>{plain(card.person.office)}</dd>
                          </>
                        )}
                        {card.person?.employer && (
                          <>
                            <dt>Employer</dt>
                            <dd>{plain(card.person.employer)}</dd>
                          </>
                        )}
                      </dl>
                      {links.length > 0 && (
                        <div className="contact-actions">
                          {links.map((l) => (
                            <button key={l.channel} onClick={() => open_(l.url)} title={l.url}>
                              {l.label}
                            </button>
                          ))}
                        </div>
                      )}
                    </>
                  )
                })()}
                {card.person?.role && (
                  <>
                    <h4>Work with the DT team</h4>
                    <p className="org-card-text">{plain(card.person.role)}</p>
                  </>
                )}
                {card.person ? (
                  <button onClick={() => onOpen(card.person!.path)}>Open page</button>
                ) : (
                  <p className="muted small">On the org chart only; no person page.</p>
                )}
              </aside>
            )}
          </div>
        )}
        {status && <div className="error small">{status}</div>}
      </div>
    </div>
  )
}
