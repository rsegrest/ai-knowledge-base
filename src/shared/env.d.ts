import type { FlavorBundle } from './types'

declare global {
  /** Build flavor id ("oss" for the public build). Set by BUILD_FLAVOR at build time. */
  const __BUILD_FLAVOR__: string
  /** Presets, branding, contacts, model catalog and policy defaults for this build. See scripts/flavor.ts. */
  const __FLAVOR_BUNDLE__: FlavorBundle
}
export {}
