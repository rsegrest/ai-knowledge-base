import { app } from 'electron'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ManagedSettings } from '@shared/types'
import { mergePolicy } from '@shared/policy'
import { USER_DATA_DIR } from './userData'

/**
 * System-wide, read-only policy that IT can deploy so users can't change it:
 *   Windows  %ProgramData%\ai-knowledge-base\managed-settings.json
 *   macOS    /Library/Application Support/ai-knowledge-base/managed-settings.json
 *   Linux    /etc/ai-knowledge-base/managed-settings.json
 * Values in it override the build's own defaults (config/<flavor>/managed-settings.json).
 */
export function managedSettingsPaths(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): string[] {
  if (platform === 'win32') return [join(env.ProgramData || 'C:\\ProgramData', USER_DATA_DIR, 'managed-settings.json')]
  if (platform === 'darwin') return [join('/Library/Application Support', USER_DATA_DIR, 'managed-settings.json')]
  return [join('/etc', USER_DATA_DIR, 'managed-settings.json')]
}

export function readManagedSettings(paths: string[]): { policy: ManagedSettings | null; path: string | null; error?: string } {
  for (const p of paths) {
    if (!existsSync(p)) continue
    try {
      return { policy: JSON.parse(readFileSync(p, 'utf8')) as ManagedSettings, path: p }
    } catch (err) {
      // A broken policy file must not unlock anything: fall back to the build defaults, and say so.
      return { policy: null, path: p, error: `Couldn't read ${p}: ${(err as Error).message}` }
    }
  }
  return { policy: null, path: null }
}

let loaded: { policy: ManagedSettings; path: string | null; error?: string } | null = null

export function loadPolicy(): { policy: ManagedSettings; path: string | null; error?: string } {
  if (loaded) return loaded
  const paths = managedSettingsPaths()
  // Development builds can point at a test file. Packaged builds can't, so users can't swap in a looser policy.
  if (!app.isPackaged && process.env.AKB_MANAGED_SETTINGS) paths.unshift(process.env.AKB_MANAGED_SETTINGS)
  const system = readManagedSettings(paths)
  loaded = { policy: mergePolicy(__FLAVOR_BUNDLE__.policy, system.policy), path: system.path, error: system.error }
  return loaded
}
