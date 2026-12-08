import type { ProviderPreset } from './types'

/**
 * Known providers, loaded at build time from config/oss/presets/*.json plus any private overlay
 * (see scripts/flavor.ts). Most speak the OpenAI chat-completions dialect, so one adapter covers them.
 * Base URLs checked December 2026; providers change these, so users can edit them in Settings.
 * Policy can hide some of them at run time; the renderer gets the filtered list from appInfo().
 */
export const PROVIDER_PRESETS: ProviderPreset[] = __FLAVOR_BUNDLE__.presets

export const CUSTOM_PRESET_ID = 'custom'

export function findPreset(id: string | null | undefined): ProviderPreset | undefined {
  return PROVIDER_PRESETS.find((p) => p.id === id)
}
