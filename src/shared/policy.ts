import type { ManagedSettings, ProviderConfig, ProviderPreset } from './types'

/** System-wide policy overrides build defaults key by key. Lists are replaced, not merged. */
export function mergePolicy(build: ManagedSettings, system: ManagedSettings | null): ManagedSettings {
  if (!system) return build
  return { ...build, ...system, settings: { ...build.settings, ...system.settings } }
}

/** Presets a user may add under this policy. */
export function allowedPresets(presets: ProviderPreset[], policy: ManagedSettings): ProviderPreset[] {
  return presets.filter((p) => {
    if (policy.allowedPresets && !policy.allowedPresets.includes(p.id)) return false
    if (policy.hiddenPresets?.includes(p.id)) return false
    if (policy.hidePublicCloud && p.publicCloud) return false
    return true
  })
}

/** Whether requests may go to this configured provider. Only enforced when the policy says so. */
export function providerAllowed(cfg: ProviderConfig, presets: ProviderPreset[], policy: ManagedSettings): boolean {
  if (!policy.enforceAllowedProviders) return true
  if (!cfg.presetId) return policy.allowCustomProviders !== false
  const preset = allowedPresets(presets, policy).find((p) => p.id === cfg.presetId)
  if (!preset) return false
  // A locked address means a preset can't be pointed somewhere else.
  if (policy.lockServerAddress && preset.baseUrl.replace(/\/+$/, '') !== cfg.baseUrl.replace(/\/+$/, '')) return false
  return true
}
