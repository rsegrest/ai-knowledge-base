import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import type { ContactsConfig, FlavorBundle, FlavorInfo, ManagedSettings, ModelCatalog, ProviderPreset } from '../src/shared/types'

/**
 * Build flavors. `config/oss/` is the public default. Any other flavor is a folder of the same
 * shape that is applied on top of it at build time:
 *
 *   BUILD_FLAVOR=<id>                looks for <id>-overlay/ then config/<id>/ in the repo
 *   FLAVOR_DIR=/path/to/overlay      uses that folder instead
 *
 * Folder contents (every file optional):
 *   flavor.json            FlavorInfo fields, plus "replacePresets": true to drop the built-in presets
 *   presets/*.json         one ProviderPreset per file (or an array); same id replaces a built-in
 *   contacts.json          ContactsConfig fields
 *   models.json            ModelCatalog fields; "models" replaces the list, other fields override
 *   managed-settings.json  build-time policy defaults (a system-wide file still overrides them)
 *
 * Overlay folders are never committed to the public repo (see .gitignore).
 */

function readJson<T>(file: string): T | undefined {
  if (!existsSync(file)) return undefined
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T
  } catch (err) {
    throw new Error(`Couldn't read ${file}: ${(err as Error).message}`)
  }
}

/** Keys starting with "_" are notes for maintainers (JSON has no comments) and are dropped. */
function stripNotes<T>(value: T): T {
  if (Array.isArray(value)) return value.map(stripNotes) as T
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).filter(([k]) => !k.startsWith('_')).map(([k, v]) => [k, stripNotes(v)])) as T
  return value
}

function readPresets(dir: string): ProviderPreset[] {
  const folder = join(dir, 'presets')
  if (!existsSync(folder)) return []
  const out: ProviderPreset[] = []
  for (const name of readdirSync(folder).filter((n) => n.endsWith('.json')).sort()) {
    const data = readJson<ProviderPreset | ProviderPreset[]>(join(folder, name))
    for (const p of ([] as ProviderPreset[]).concat(data ?? [])) {
      if (!p.id || !p.label || !p.kind || !p.baseUrl) throw new Error(`${join(folder, name)}: a preset needs id, label, kind and baseUrl.`)
      out.push(stripNotes(p))
    }
  }
  return out
}

export function flavorDir(id: string, repoRoot: string, env: NodeJS.ProcessEnv = process.env): string {
  if (env.FLAVOR_DIR) return isAbsolute(env.FLAVOR_DIR) ? env.FLAVOR_DIR : resolve(repoRoot, env.FLAVOR_DIR)
  for (const candidate of [join(repoRoot, `${id}-overlay`), join(repoRoot, 'config', id)]) if (existsSync(candidate)) return candidate
  throw new Error(`Build flavor "${id}" not found. Put its overlay in ${id}-overlay/ or set FLAVOR_DIR.`)
}

export function loadFlavor(id: string = process.env.BUILD_FLAVOR || 'oss', repoRoot: string = process.cwd(), env: NodeJS.ProcessEnv = process.env): FlavorBundle {
  const base = join(repoRoot, 'config', 'oss')
  const baseFlavor = stripNotes(readJson<FlavorInfo>(join(base, 'flavor.json')))
  if (!baseFlavor) throw new Error(`Missing ${join(base, 'flavor.json')}.`)
  const bundle: FlavorBundle = {
    flavor: baseFlavor,
    presets: readPresets(base),
    replacePresets: false,
    contacts: stripNotes(readJson<ContactsConfig>(join(base, 'contacts.json')))!,
    models: stripNotes(readJson<ModelCatalog>(join(base, 'models.json')))!,
    policy: stripNotes(readJson<ManagedSettings>(join(base, 'managed-settings.json'))) ?? {}
  }
  if (id === 'oss' && !env.FLAVOR_DIR) return bundle

  const dir = flavorDir(id, repoRoot, env)
  const f = stripNotes(readJson<Partial<FlavorInfo> & { replacePresets?: boolean }>(join(dir, 'flavor.json')) ?? {})
  const { replacePresets, ...flavor } = f
  bundle.flavor = { ...bundle.flavor, ...flavor, id }
  bundle.replacePresets = !!replacePresets
  const extra = readPresets(dir)
  bundle.presets = [...(replacePresets ? [] : bundle.presets.filter((p) => !extra.some((x) => x.id === p.id))), ...extra]
  bundle.contacts = { ...bundle.contacts, ...stripNotes(readJson<Partial<ContactsConfig>>(join(dir, 'contacts.json')) ?? {}) }
  bundle.models = { ...bundle.models, ...stripNotes(readJson<Partial<ModelCatalog>>(join(dir, 'models.json')) ?? {}) }
  bundle.policy = { ...bundle.policy, ...stripNotes(readJson<ManagedSettings>(join(dir, 'managed-settings.json')) ?? {}) }
  return bundle
}
