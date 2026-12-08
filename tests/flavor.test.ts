import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { contactLinks, contactsFromCsv, contactsFromVcard, parseSlackLink } from '../src/shared/contacts'
import { filterCatalog, pickProfile, suggestModels } from '../src/shared/models'
import { allowedPresets, mergePolicy, providerAllowed } from '../src/shared/policy'
import { loadFlavor } from '../scripts/flavor'
import { parseNvidiaSmi } from '../src/main/hardware'
import type { ContactsConfig, ModelCatalog, ProviderPreset } from '../src/shared/types'

const cfg: ContactsConfig = {
  channels: ['teams-chat', 'teams-call', 'teams-video', 'jabber-call', 'jabber-im', 'email', 'slack'],
  teamsHost: 'teams.microsoft.com',
  teamsTenantId: null,
  slackTeamId: 'T0DEFAULT',
  jabberCallScheme: 'ciscotel',
  jabberImScheme: 'im'
}

describe('contact links', () => {
  it('builds Teams, Jabber, email and Slack links from the fields a contact has', () => {
    const links = contactLinks({ id: '1', name: 'Ada', email: 'ada@example.org', phone: '+1 (555) 010-0100', sip: 'ada@example.org', slackUserId: 'U123ABC45' }, cfg)
    const by = Object.fromEntries(links.map((l) => [l.channel, l.url]))
    expect(by['teams-chat']).toBe('https://teams.microsoft.com/l/chat/0/0?users=ada%40example.org')
    expect(by['teams-video']).toBe('https://teams.microsoft.com/l/call/0/0?users=ada%40example.org&withVideo=true')
    expect(by['jabber-call']).toBe('ciscotel:+15550100100')
    expect(by['jabber-im']).toBe('im:ada@example.org')
    expect(by.email).toBe('mailto:ada@example.org')
    expect(by.slack).toBe('slack://user?team=T0DEFAULT&id=U123ABC45')
  })

  it('hides channels a contact has no details for, and channels the build turns off', () => {
    const links = contactLinks({ id: '1', name: 'Bo', telegram: '@bo' }, cfg)
    expect(links).toEqual([])
  })

  it('uses the GCC High host and tenant when configured, and Outlook when asked', () => {
    const gov = { ...cfg, teamsHost: 'gov.teams.microsoft.us', teamsTenantId: 'tid' }
    const links = contactLinks({ id: '1', name: 'C', email: 'c@x.gov' }, gov, 'ms-outlook')
    expect(links[0].url).toBe('https://gov.teams.microsoft.us/l/chat/0/0?users=c%40x.gov&tenantId=tid')
    expect(links.find((l) => l.channel === 'email')!.url).toBe('ms-outlook://compose?to=c%40x.gov')
  })

  it('reads Slack ids from profile links', () => {
    expect(parseSlackLink('https://acme.slack.com/team/U012AB3CD')).toEqual({ userId: 'U012AB3CD' })
    expect(parseSlackLink('https://app.slack.com/client/T0123ABCD/C999/user_profile/U012AB3CD')).toEqual({ teamId: 'T0123ABCD', userId: 'U012AB3CD' })
    expect(parseSlackLink('slack://user?team=T1&id=U2ABCDEFG')).toEqual({ teamId: 'T1', userId: 'U2ABCDEFG' })
    expect(parseSlackLink('not a link')).toBeNull()
  })
})

describe('contact import', () => {
  let n = 0
  const id = (): string => `id${++n}`
  it('reads an Outlook-style CSV with quoted fields', () => {
    const csv = '\uFEFFFirst Name,Last Name,E-mail Address,Business Phone,Company\r\nAda,Lovelace,ada@example.org,"+1 555, ext 2",Analytical\r\n,,,,\r\n'
    expect(contactsFromCsv(csv, id)).toEqual([{ id: 'id1', name: 'Ada Lovelace', email: 'ada@example.org', phone: '+1 555, ext 2', organization: 'Analytical' }])
  })
  it('reads vCards, including folded lines and SIP addresses', () => {
    const vcf = 'BEGIN:VCARD\r\nVERSION:3.0\r\nN:Hopper;Grace;;;\r\nTITLE:Rear\r\n  Admiral\r\nEMAIL;TYPE=WORK:grace@example.org\r\nIMPP:sip:grace@example.org\r\nEND:VCARD\r\n'
    const [c] = contactsFromVcard(vcf, id)
    expect(c).toMatchObject({ name: 'Grace Hopper', title: 'Rear Admiral', email: 'grace@example.org', sip: 'grace@example.org' })
  })
})

const catalog: ModelCatalog = {
  exclude_origin: ['CN'],
  approved: [],
  profiles: [
    { id: 'cpu', label: 'CPU', memory: '', minGb: 0 },
    { id: 'entry', label: 'Entry', memory: '', minGb: 8 },
    { id: 'mid', label: 'Mid', memory: '', minGb: 12 },
    { id: 'high', label: 'High', memory: '', minGb: 24 }
  ],
  models: [
    { name: 'Llama', developer: 'Meta', developer_country: 'US', base_model_country: 'US', license: 'x', sizeGb: 5, use: 'chat', profiles: ['entry'] },
    { name: 'Qwen', developer: 'Alibaba', developer_country: 'CN', base_model_country: 'CN', license: 'x', sizeGb: 5, use: 'chat', profiles: ['entry'] },
    { name: 'R1 Distill Llama', developer: 'DeepSeek', developer_country: 'CN', base_model_country: 'US', license: 'x', sizeGb: 5, use: 'chat', profiles: ['entry'] },
    { name: 'US tune of Qwen', developer: 'Someone', developer_country: 'US', base_model_country: 'CN', license: 'x', sizeGb: 5, use: 'chat', profiles: ['entry'] },
    { name: 'Embed', developer: 'Nomic', developer_country: 'US', base_model_country: 'US', license: 'x', sizeGb: 0.3, use: 'embedding', profiles: ['entry'] }
  ]
}

describe('local model catalog', () => {
  it('excludes a model if either its developer or its base model is from an excluded country', () => {
    expect(filterCatalog(catalog).models.map((m) => m.name)).toEqual(['Llama', 'Embed'])
    expect(filterCatalog({ ...catalog, exclude_origin: [] }).models).toHaveLength(5)
    expect(filterCatalog({ ...catalog, exclude_origin: [], approved: ['Embed'] }).models.map((m) => m.name)).toEqual(['Embed'])
  })

  it('picks a profile from VRAM, unified memory, or RAM', () => {
    const base = { platform: 'linux', arch: 'x64', appleSilicon: false }
    expect(pickProfile(catalog, { ...base, ramGb: 64, gpus: [{ vendor: 'NVIDIA', name: 'RTX', vramGb: 16 }] }).profileId).toBe('mid')
    expect(pickProfile(catalog, { ...base, ramGb: 32, gpus: [] }).profileId).toBe('cpu')
    expect(pickProfile(catalog, { ...base, platform: 'darwin', arch: 'arm64', appleSilicon: true, ramGb: 36, gpus: [] }).profileId).toBe('high')
    const hw = { ...base, ramGb: 16, gpus: [{ vendor: 'NVIDIA', name: 'RTX', vramGb: 8 }] }
    const s = suggestModels(catalog, { ...hw, ...pickProfile(catalog, hw) })
    expect(s.chat.map((m) => m.name)).toEqual(['Llama'])
    expect(s.supporting.map((m) => m.name)).toEqual(['Embed'])
  })

  it('reads nvidia-smi output', () => {
    expect(parseNvidiaSmi('NVIDIA RTX 5000 Ada Generation Laptop GPU, 16376\n')).toEqual([{ vendor: 'NVIDIA', name: 'NVIDIA RTX 5000 Ada Generation Laptop GPU', vramGb: 16 }])
  })

  it('ships a public catalog where every model has origin and license fields', () => {
    const { models } = loadFlavor('oss', process.cwd(), {})
    expect(models.models.length).toBeGreaterThan(10)
    for (const m of models.models) {
      expect(m.developer_country, m.name).toMatch(/^[A-Z]{2}$/)
      expect(m.base_model_country, m.name).toMatch(/^[A-Z]{2}$/)
      expect(m.license, m.name).toBeTruthy()
    }
  })
})

const presets: ProviderPreset[] = [
  { id: 'cloud', label: 'Cloud', kind: 'openai-compatible', baseUrl: 'https://c/v1', needsKey: true, local: false, publicCloud: true },
  { id: 'inside', label: 'Inside', kind: 'openai-compatible', baseUrl: 'https://i/v1', needsKey: true, local: false },
  { id: 'ollama', label: 'Ollama', kind: 'openai-compatible', baseUrl: 'http://localhost:11434/v1', needsKey: false, local: true }
]

describe('policy', () => {
  it('hides public clouds and listed presets', () => {
    expect(allowedPresets(presets, { hidePublicCloud: true }).map((p) => p.id)).toEqual(['inside', 'ollama'])
    expect(allowedPresets(presets, { hiddenPresets: ['ollama'], allowedPresets: ['cloud', 'ollama'] }).map((p) => p.id)).toEqual(['cloud'])
  })

  it('blocks sending to providers outside the policy only when enforced', () => {
    const p = { hidePublicCloud: true }
    const cloudCfg = { id: 'cloud', presetId: 'cloud', label: 'Cloud', kind: 'openai-compatible' as const, baseUrl: 'https://c/v1', hasKey: true, model: 'm' }
    expect(providerAllowed(cloudCfg, presets, p)).toBe(true)
    expect(providerAllowed(cloudCfg, presets, { ...p, enforceAllowedProviders: true })).toBe(false)
    const custom = { ...cloudCfg, id: 'x', presetId: null }
    expect(providerAllowed(custom, presets, { enforceAllowedProviders: true, allowCustomProviders: false })).toBe(false)
    const moved = { ...cloudCfg, id: 'inside', presetId: 'inside', baseUrl: 'https://elsewhere/v1' }
    expect(providerAllowed(moved, presets, { enforceAllowedProviders: true, lockServerAddress: true })).toBe(false)
  })

  it('lets a system-wide file override build defaults', () => {
    expect(mergePolicy({ hidePublicCloud: true, settings: { theme: 'dark' } }, { hidePublicCloud: false, settings: { mailHandler: 'ms-outlook' } })).toEqual({
      hidePublicCloud: false,
      settings: { theme: 'dark', mailHandler: 'ms-outlook' }
    })
  })
})

describe('build flavors', () => {
  it('applies an overlay folder on top of the public defaults', () => {
    const dir = mkdtempSync(join(tmpdir(), 'akb-flavor-'))
    mkdirSync(join(dir, 'presets'))
    writeFileSync(join(dir, 'flavor.json'), JSON.stringify({ productName: 'Org KB', _note: 'dropped' }))
    writeFileSync(join(dir, 'presets', 'inside.json'), JSON.stringify({ id: 'inside', label: 'Inside', kind: 'openai-compatible', baseUrl: 'https://i/v1', needsKey: true, local: false }))
    writeFileSync(join(dir, 'presets', 'ollama.json'), JSON.stringify({ id: 'ollama', label: 'Ollama (approved)', kind: 'openai-compatible', baseUrl: 'http://localhost:11434/v1', needsKey: false, local: true }))
    writeFileSync(join(dir, 'contacts.json'), JSON.stringify({ channels: ['email'] }))
    writeFileSync(join(dir, 'models.json'), JSON.stringify({ exclude_origin: ['CN'] }))
    writeFileSync(join(dir, 'managed-settings.json'), JSON.stringify({ hidePublicCloud: true }))
    const b = loadFlavor('org', process.cwd(), { FLAVOR_DIR: dir })
    expect(b.flavor).toMatchObject({ id: 'org', productName: 'Org KB' })
    expect((b.flavor as unknown as Record<string, unknown>)._note).toBeUndefined()
    expect(b.presets.filter((p) => p.id === 'ollama')).toEqual([expect.objectContaining({ label: 'Ollama (approved)' })])
    expect(b.presets.some((p) => p.id === 'inside')).toBe(true)
    expect(b.contacts.channels).toEqual(['email'])
    expect(b.contacts.teamsHost).toBe('teams.microsoft.com')
    expect(b.models.exclude_origin).toEqual(['CN'])
    expect(b.models.models.length).toBeGreaterThan(10)
    expect(b.policy.hidePublicCloud).toBe(true)
  })

  it('refuses an unknown flavor instead of silently building the public one', () => {
    expect(() => loadFlavor('missing-flavor', process.cwd(), {})).toThrow(/not found/)
  })
})
