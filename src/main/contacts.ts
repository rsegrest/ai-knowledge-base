import { app } from 'electron'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Contact } from '@shared/types'

/** Contacts are private to this computer: kept in the user-data folder, never in a knowledge base. */
function file(): string {
  const d = app.getPath('userData')
  if (!existsSync(d)) mkdirSync(d, { recursive: true })
  return join(d, 'contacts.json')
}

export function loadContacts(): Contact[] {
  try {
    const data = JSON.parse(readFileSync(file(), 'utf8'))
    return Array.isArray(data) ? data : []
  } catch {
    return []
  }
}

export function saveContacts(list: Contact[]): Contact[] {
  const clean = list.filter((c) => c && typeof c.id === 'string' && typeof c.name === 'string')
  writeFileSync(file(), JSON.stringify(clean, null, 2), { mode: 0o600 })
  return clean
}

/** Adds imported contacts, skipping ones whose email (or name, without an email) is already there. */
export function mergeContacts(existing: Contact[], incoming: Contact[]): { list: Contact[]; added: number } {
  const key = (c: Contact): string => (c.email ? c.email.toLowerCase() : `name:${c.name.toLowerCase()}`)
  const seen = new Set(existing.map(key))
  const fresh = incoming.filter((c) => {
    const k = key(c)
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
  return { list: [...existing, ...fresh], added: fresh.length }
}
