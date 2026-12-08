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
  theme: 'system'
}

function dir(): string {
  const d = app.getPath('userData')
  if (!existsSync(d)) mkdirSync(d, { recursive: true })
  return d
}
const settingsFile = (): string => join(dir(), 'settings.json')
const keysFile = (): string => join(dir(), 'keys.json')

let cache: AppSettings | null = null

export function getSettings(): AppSettings {
  if (cache) return cache
  try {
    cache = { ...DEFAULTS, ...JSON.parse(readFileSync(settingsFile(), 'utf8')) }
  } catch {
    cache = { ...DEFAULTS }
  }
  return cache!
}

export function saveSettings(patch: Partial<AppSettings>): AppSettings {
  cache = { ...getSettings(), ...patch }
  writeFileSync(settingsFile(), JSON.stringify(cache, null, 2))
  return cache
}

type KeyStore = Record<string, { enc: boolean; value: string }>

function readKeys(): KeyStore {
  try {
    return JSON.parse(readFileSync(keysFile(), 'utf8'))
  } catch {
    return {}
  }
}

export function setApiKey(providerId: string, key: string | null): void {
  const keys = readKeys()
  if (!key) delete keys[providerId]
  else if (safeStorage.isEncryptionAvailable())
    keys[providerId] = { enc: true, value: safeStorage.encryptString(key).toString('base64') }
  // Some Linux desktops have no keyring. Fall back to plain storage in the user's own profile folder.
  else keys[providerId] = { enc: false, value: key }
  writeFileSync(keysFile(), JSON.stringify(keys), { mode: 0o600 })
}

export function getApiKey(providerId: string): string | null {
  const entry = readKeys()[providerId]
  if (!entry) return null
  try {
    return entry.enc ? safeStorage.decryptString(Buffer.from(entry.value, 'base64')) : entry.value
  } catch {
    return null
  }
}
