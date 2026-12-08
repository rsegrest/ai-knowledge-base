import { app, safeStorage } from 'electron'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AppSettings } from '@shared/types'

/**
 * Settings live in the OS user-data folder as JSON. API keys are kept in a separate file and
 * encrypted with Electron safeStorage (Keychain on macOS, DPAPI on Windows, libsecret/kwallet on Linux).
 * Keys never cross into the renderer process.
 */

const DEFAULTS: AppSettings = {
  knowledgeBasePath: null,
  recentKnowledgeBases: [],
  providers: [],
  activeProviderId: null,
  customSystemPrompt: '',
  theme: 'system',
  noticeAcknowledged: null,
  mailHandler: 'mailto',
  certificateChoices: {}
}

/** Values an administrator locked through managed-settings.json. They win over anything saved. */
let forced: Partial<AppSettings> = {}

export function setForcedSettings(values: Partial<AppSettings> | undefined): void {
  forced = { ...(values ?? {}) }
}

function dir(): string {
  const d = app.getPath('userData')
  if (!existsSync(d)) mkdirSync(d, { recursive: true })
  return d
}
const settingsFile = (): string => join(dir(), 'settings.json')
const keysFile = (): string => join(dir(), 'keys.json')

let cache: AppSettings | null = null

function saved(): AppSettings {
  if (cache) return cache
  try {
    cache = { ...DEFAULTS, ...JSON.parse(readFileSync(settingsFile(), 'utf8')) }
  } catch {
    cache = { ...DEFAULTS }
  }
  return cache!
}

export function getSettings(): AppSettings {
  return { ...saved(), ...forced }
}

export function saveSettings(patch: Partial<AppSettings>): AppSettings {
  const allowed = Object.fromEntries(Object.entries(patch).filter(([k]) => !(k in forced)))
  cache = { ...saved(), ...allowed }
  writeFileSync(settingsFile(), JSON.stringify(cache, null, 2))
  return getSettings()
}

type KeyStore = Record<string, { enc: boolean; value: string }>

function readKeys(): KeyStore {
  try {
    return JSON.parse(readFileSync(keysFile(), 'utf8'))
  } catch {
    return {}
  }
}

function setSecret(id: string, value: string | null): void {
  const keys = readKeys()
  if (!value) delete keys[id]
  else if (safeStorage.isEncryptionAvailable())
    keys[id] = { enc: true, value: safeStorage.encryptString(value).toString('base64') }
  // Some Linux desktops have no keyring. Fall back to plain storage in the user's own profile folder.
  else keys[id] = { enc: false, value }
  writeFileSync(keysFile(), JSON.stringify(keys), { mode: 0o600 })
}

function getSecret(id: string): string | null {
  const entry = readKeys()[id]
  if (!entry) return null
  try {
    return entry.enc ? safeStorage.decryptString(Buffer.from(entry.value, 'base64')) : entry.value
  } catch {
    return null
  }
}

export function setApiKey(providerId: string, key: string | null): void {
  setSecret(providerId, key)
}

export function getApiKey(providerId: string): string | null {
  return getSecret(providerId)
}

/** Account emails are kept with the keys (encrypted) rather than in settings.json. */
export function setProviderEmail(providerId: string, email: string | null): void {
  setSecret(`${providerId}#email`, email)
}

export function getProviderEmail(providerId: string): string | null {
  return getSecret(`${providerId}#email`)
}
