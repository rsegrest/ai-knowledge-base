import type { CatalogModel, HardwareProfile, ModelCatalog, ModelSuggestions } from './types'

/** A model is left out if the organization that released it, or its base model's developer, is from an excluded country. */
export function originExcluded(m: CatalogModel, exclude: string[]): boolean {
  const ex = exclude.map((c) => c.toUpperCase())
  return ex.includes(m.developer_country.toUpperCase()) || ex.includes(m.base_model_country.toUpperCase())
}

export function filterCatalog(catalog: ModelCatalog, extraExclude: string[] = []): { models: CatalogModel[]; excluded: string[] } {
  const excluded = [...new Set([...catalog.exclude_origin, ...extraExclude].map((c) => c.toUpperCase()))]
  const approved = new Set(catalog.approved)
  const models = catalog.models.filter((m) => !originExcluded(m, excluded) && (approved.size === 0 || approved.has(m.name)))
  return { models, excluded }
}

/**
 * Picks the catalog profile for this machine. A discrete GPU's VRAM decides; without one the
 * CPU profile applies. Apple Silicon can use about 70% of unified memory for a model.
 */
export function pickProfile(catalog: ModelCatalog, hw: Omit<HardwareProfile, 'profileId' | 'usableGb' | 'detail'>): { profileId: string; usableGb: number; detail: string } {
  const vram = Math.max(0, ...hw.gpus.map((g) => g.vramGb ?? 0))
  let usableGb: number
  let detail: string
  if (hw.appleSilicon) {
    usableGb = Math.floor(hw.ramGb * 0.7)
    detail = `Apple Silicon with ${hw.ramGb} GB unified memory; about ${usableGb} GB can hold a model.`
  } else if (vram >= 6) {
    usableGb = vram
    const gpu = hw.gpus.find((g) => (g.vramGb ?? 0) === vram)
    detail = `${gpu?.name ?? 'GPU'} with ${vram} GB of video memory.`
  } else {
    usableGb = hw.ramGb
    detail = `No GPU with enough memory found; suggestions run on the CPU with ${hw.ramGb} GB of RAM (slower).`
  }
  const gpuProfiles = catalog.profiles.filter((p) => p.minGb > 0).sort((a, b) => b.minGb - a.minGb)
  const cpu = catalog.profiles.find((p) => p.minGb === 0)
  const useGpuProfiles = hw.appleSilicon || vram >= 6
  const match = useGpuProfiles ? gpuProfiles.find((p) => usableGb >= p.minGb) : undefined
  return { profileId: match?.id ?? cpu?.id ?? catalog.profiles[0]?.id ?? 'cpu', usableGb, detail }
}

export function suggestModels(catalog: ModelCatalog, hardware: HardwareProfile, extraExclude: string[] = []): ModelSuggestions {
  const { models, excluded } = filterCatalog(catalog, extraExclude)
  const forProfile = models.filter((m) => m.profiles.includes(hardware.profileId))
  return {
    hardware,
    profile: catalog.profiles.find((p) => p.id === hardware.profileId) ?? null,
    chat: forProfile.filter((m) => m.use === 'chat'),
    supporting: forProfile.filter((m) => m.use !== 'chat'),
    excludedOrigins: excluded
  }
}
