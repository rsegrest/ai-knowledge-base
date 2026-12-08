import type { Contact, ContactChannelId, ContactLink, ContactsConfig } from './types'

/**
 * Contact links open the user's installed apps through shell.openExternal, so no credentials
 * pass through this app. Which channels appear is set by the build's contacts.json.
 */

const enc = encodeURIComponent

export const CHANNEL_LABELS: Record<ContactChannelId, string> = {
  'teams-chat': 'Teams chat',
  'teams-call': 'Teams call',
  'teams-video': 'Teams video',
  'jabber-call': 'Jabber call',
  'jabber-im': 'Jabber IM',
  email: 'Email',
  slack: 'Slack',
  phone: 'Phone',
  telegram: 'Telegram',
  discord: 'Discord'
}

/** URL schemes contact links may use. The main process refuses anything else. */
export const CONTACT_SCHEMES = ['https:', 'mailto:', 'ms-outlook:', 'ciscotel:', 'tel:', 'sip:', 'im:', 'xmpp:', 'slack:', 'tg:', 'discord:']

function phoneDigits(phone: string): string {
  return phone.replace(/[^\d+]/g, '')
}

function teams(cfg: ContactsConfig, kind: 'chat' | 'call', email: string, extra = ''): string {
  const tenant = cfg.teamsTenantId ? `&tenantId=${enc(cfg.teamsTenantId)}` : ''
  return `https://${cfg.teamsHost}/l/${kind}/0/0?users=${enc(email)}${extra}${tenant}`
}

export function emailLink(email: string, handler: 'mailto' | 'ms-outlook', subject = '', body = ''): string {
  const q = [subject && `subject=${enc(subject)}`, body && `body=${enc(body)}`].filter(Boolean).join('&')
  if (handler === 'ms-outlook') return `ms-outlook://compose?to=${enc(email)}${q ? `&${q}` : ''}`
  return `mailto:${email}${q ? `?${q}` : ''}`
}

/** One link per enabled channel that this contact has the details for. */
export function contactLinks(contact: Contact, cfg: ContactsConfig, mailHandler: 'mailto' | 'ms-outlook' = 'mailto'): ContactLink[] {
  const out: ContactLink[] = []
  const add = (channel: ContactChannelId, url: string | null): void => {
    if (url) out.push({ channel, label: CHANNEL_LABELS[channel], url })
  }
  for (const ch of cfg.channels) {
    switch (ch) {
      case 'teams-chat':
        add(ch, contact.email ? teams(cfg, 'chat', contact.email) : null)
        break
      case 'teams-call':
        add(ch, contact.email ? teams(cfg, 'call', contact.email) : null)
        break
      case 'teams-video':
        add(ch, contact.email ? teams(cfg, 'call', contact.email, '&withVideo=true') : null)
        break
      case 'jabber-call': {
        const sip = contact.sip?.trim()
        const phone = contact.phone ? phoneDigits(contact.phone) : ''
        if (cfg.jabberCallScheme === 'sip') add(ch, sip ? `sip:${sip}` : null)
        else add(ch, phone ? `${cfg.jabberCallScheme}:${phone}` : sip ? `sip:${sip}` : null)
        break
      }
      case 'jabber-im': {
        const im = contact.jabber?.trim() || contact.sip?.trim()
        add(ch, im ? `${cfg.jabberImScheme}:${im}` : null)
        break
      }
      case 'email':
        add(ch, contact.email ? emailLink(contact.email, mailHandler) : null)
        break
      case 'slack': {
        const team = contact.slackTeamId || cfg.slackTeamId
        add(ch, team && contact.slackUserId ? `slack://user?team=${enc(team)}&id=${enc(contact.slackUserId)}` : null)
        break
      }
      case 'phone':
        add(ch, contact.phone ? `tel:${phoneDigits(contact.phone)}` : null)
        break
      case 'telegram':
        add(ch, contact.telegram ? `tg://resolve?domain=${enc(contact.telegram.replace(/^@/, ''))}` : null)
        break
      case 'discord':
        add(ch, contact.discordId ? `discord://-/users/${enc(contact.discordId)}` : null)
        break
    }
  }
  return out
}

/**
 * Reads the team and member ids from a Slack profile link, e.g.
 * https://acme.slack.com/team/U012AB3CD, https://app.slack.com/client/T012/D034/user_profile/U056,
 * or slack://user?team=T012&id=U056.
 */
export function parseSlackLink(link: string): { teamId?: string; userId?: string } | null {
  const s = link.trim()
  const fromQuery = /[?&]team=([A-Z0-9]+)/i.exec(s)
  const idQuery = /[?&]id=([UW][A-Z0-9]+)/i.exec(s)
  if (idQuery) return { teamId: fromQuery?.[1], userId: idQuery[1] }
  const client = /\/client\/([TE][A-Z0-9]+)\/.*?\/?(?:user_profile\/)?([UW][A-Z0-9]{6,})/i.exec(s)
  if (client) return { teamId: client[1], userId: client[2] }
  const team = /\/team\/([UW][A-Z0-9]{6,})/i.exec(s)
  if (team) return { userId: team[1] }
  const bare = /^([UW][A-Z0-9]{6,})$/.exec(s)
  if (bare) return { userId: bare[1] }
  return null
}

// ---------- Import ----------

/** Minimal RFC 4180 CSV reader: quoted fields, doubled quotes, CRLF. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"'
        i++
      } else if (c === '"') quoted = false
      else field += c
    } else if (c === '"') quoted = true
    else if (c === ',') {
      row.push(field)
      field = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else field += c
  }
  if (field || row.length) {
    row.push(field)
    rows.push(row)
  }
  return rows.filter((r) => r.some((f) => f.trim()))
}

const CSV_FIELDS: Array<[keyof Contact, RegExp]> = [
  ['name', /^(display ?name|full ?name|name)$/i],
  ['title', /^(job ?title|title)$/i],
  ['organization', /^(company|organi[sz]ation|org|department)$/i],
  ['email', /^(e-?mail( ?address)?|e-?mail 1|upn|user ?principal ?name)$/i],
  ['phone', /^(phone|business ?phone|work ?phone|telephone|mobile( ?phone)?)$/i],
  ['sip', /^(sip|sip ?(uri|address))$/i],
  ['jabber', /^(jabber|im|im ?address|xmpp)$/i],
  ['slackTeamId', /^slack ?team( ?id)?$/i],
  ['slackUserId', /^slack( ?(user|member))?( ?id)?$/i],
  ['notes', /^notes?$/i]
]

/** Contacts from a CSV with a header row (Outlook and most directory exports work). */
export function contactsFromCsv(text: string, newId: () => string): Contact[] {
  const [header, ...rows] = parseCsv(text.replace(/^\uFEFF/, ''))
  if (!header) return []
  const map = header.map((h) => CSV_FIELDS.find(([, re]) => re.test(h.trim()))?.[0])
  const first = header.findIndex((h) => /^first ?name$/i.test(h.trim()))
  const last = header.findIndex((h) => /^last ?name$/i.test(h.trim()))
  return rows
    .map((r) => {
      const c: Contact = { id: newId(), name: '' }
      map.forEach((key, i) => {
        const v = r[i]?.trim()
        if (key && v) (c as unknown as Record<string, string>)[key] = v
      })
      if (!c.name) c.name = [r[first], r[last]].filter((x) => x?.trim()).join(' ').trim()
      if (c.slackUserId) {
        const parsed = parseSlackLink(c.slackUserId)
        if (parsed?.userId) {
          c.slackUserId = parsed.userId
          if (parsed.teamId && !c.slackTeamId) c.slackTeamId = parsed.teamId
        }
      }
      if (!c.name) c.name = c.email ?? ''
      return c
    })
    .filter((c) => c.name)
}

function unfoldVcard(text: string): string[] {
  return text.replace(/\r\n|\r/g, '\n').replace(/\n[ \t]/g, '').split('\n')
}

function vcardValue(v: string): string {
  return v.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1').trim()
}

/** Contacts from a .vcf file (vCard 3.0 or 4.0), one per BEGIN:VCARD block. */
export function contactsFromVcard(text: string, newId: () => string): Contact[] {
  const out: Contact[] = []
  let cur: Contact | null = null
  let n = ''
  for (const line of unfoldVcard(text)) {
    const colon = line.indexOf(':')
    if (colon < 0) continue
    const [prop, ...params] = line.slice(0, colon).split(';')
    const name = prop.replace(/^item\d+\./i, '').toUpperCase()
    const value = line.slice(colon + 1)
    if (name === 'BEGIN' && /vcard/i.test(value)) {
      cur = { id: newId(), name: '' }
      n = ''
    } else if (name === 'END' && cur) {
      if (!cur.name && n) {
        const [family, given] = n.split(';')
        cur.name = [given, family].filter((x) => x?.trim()).join(' ')
      }
      if (!cur.name && cur.email) cur.name = cur.email
      if (cur.name) out.push(cur)
      cur = null
    } else if (cur) {
      const v = vcardValue(value)
      const p = params.join(';').toUpperCase()
      if (name === 'FN') cur.name = v
      else if (name === 'N') n = value
      else if (name === 'TITLE') cur.title = v
      else if (name === 'ORG') cur.organization = v.split(';').filter(Boolean).join(', ')
      else if (name === 'EMAIL' && !cur.email) cur.email = v.replace(/^mailto:/i, '')
      else if (name === 'TEL' && (!cur.phone || /WORK/.test(p))) cur.phone = v.replace(/^tel:/i, '')
      else if (name === 'IMPP' || name === 'X-JABBER') {
        if (/^sip:/i.test(v)) cur.sip = v.slice(4)
        else cur.jabber = v.replace(/^(xmpp|im):/i, '')
      } else if (name === 'X-SIP') cur.sip = v.replace(/^sip:/i, '')
      else if (name === 'NOTE') cur.notes = v
    }
  }
  return out
}
