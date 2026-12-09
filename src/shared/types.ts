/** Wire format for every provider. Adapters translate to and from it. */
export type ProviderKind = 'anthropic' | 'openai-compatible' | 'asksage'

/** Where provider-side usage numbers come from, if the provider offers any. */
export type ProviderUsageSource = 'asksage-monthly' | 'litellm-key'

/** Tells users where their prompt goes. Shown in the chat header. */
export interface DataNotice {
  /** local: never leaves the computer; internal: a service run by the user's organization; external: a public service. */
  level: 'local' | 'internal' | 'external'
  text: string
}

export interface ProviderPreset {
  id: string
  label: string
  kind: ProviderKind
  baseUrl: string
  /** Local servers usually need no key. */
  needsKey: boolean
  local: boolean
  docsUrl?: string
  /** Shown in the setup wizard under the name. */
  hint?: string
  /** Used when the model list can't be fetched. */
  suggestedModels?: string[]
  /** Model ids matching this regular expression are left out of the model list (image, embedding models). */
  excludeModels?: string
  /** Ask for an account email as well as the key (Ask Sage exchanges email + API key for a session token). */
  needsEmail?: boolean
  usageSource?: ProviderUsageSource
  dataNotice?: DataNotice
  /** Public cloud services an organization may want to hide. */
  publicCloud?: boolean
}

export interface ProviderConfig {
  /** Unique per configured provider. Equals preset id for presets, random for custom. */
  id: string
  presetId: string | null
  label: string
  kind: ProviderKind
  baseUrl: string
  /** Whether an encrypted key is stored. The key itself never reaches the renderer. */
  hasKey: boolean
  model: string | null
  /** Whether an account email is stored (encrypted, like the key). */
  hasEmail?: boolean
  /** What the provider's model list said about the chosen model, if it says anything. */
  modelCuiCapable?: boolean | null
}

export interface AppSettings {
  knowledgeBasePath: string | null
  /** Wikis opened before, most recent first. Includes the current one. */
  recentKnowledgeBases: string[]
  providers: ProviderConfig[]
  activeProviderId: string | null
  /** Extra instructions appended to the built-in llm-wiki prompt. */
  customSystemPrompt: string
  theme: 'system' | 'light' | 'dark'
  /** Fingerprint of the first-run notice the user accepted, so a changed notice is shown again. */
  noticeAcknowledged: string | null
  /** How email links open. ms-outlook helps on Macs where mailto: goes to Apple Mail. */
  mailHandler: 'mailto' | 'ms-outlook'
  /** Client certificate chosen per host (SHA-256 fingerprint), for sites that ask for a smartcard certificate. */
  certificateChoices: Record<string, string>
}

export interface ModelInfo {
  id: string
  label?: string
  contextWindow?: number
  vendor?: string
  /** As reported by the provider. Not an approval decision. */
  cuiCapable?: boolean
}

export type ChatRole = 'user' | 'assistant'

export interface ChatMessage {
  role: ChatRole
  content: string
}

export interface SourceRef {
  /** Path relative to the knowledge base root, always with forward slashes. */
  path: string
  title: string
}

export interface ChatRequest {
  requestId: string
  messages: ChatMessage[]
  /** Chat session id, stored with the usage record (never the content). */
  sessionId?: string
}

export type ChatEvent =
  /** pagesSearched: how many wiki pages retrieval looked through (0 means the answer can't come from the wiki). */
  | { requestId: string; type: 'sources'; sources: SourceRef[]; pagesSearched?: number }
  | { requestId: string; type: 'delta'; text: string }
  | { requestId: string; type: 'usage'; inputTokens?: number; outputTokens?: number; estimated?: boolean }
  | { requestId: string; type: 'done' }
  | { requestId: string; type: 'error'; message: string }

export interface FileNode {
  name: string
  /** Relative to the knowledge base root, forward slashes. */
  path: string
  isDir: boolean
  /** Set on top-level nodes only: what this entry is in the wiki's layout. */
  role?: 'raw' | 'pages' | 'schema'
  children?: FileNode[]
}

export type IngestEvent =
  | { type: 'start'; total: number }
  | { type: 'file'; index: number; name: string; stage: 'copying' | 'reading' | 'writing' | 'done' | 'skipped'; detail?: string }
  | { type: 'finished'; pagesWritten: string[]; errors: string[] }

export interface IngestRequest {
  /** The wiki the user saw when they confirmed. Ingest is refused if it is no longer the open one. */
  root: string
  paths: string[]
  /** Optional guidance from the user, e.g. "focus on the test procedures". */
  note?: string
}

export interface TestResult {
  ok: boolean
  message: string
  latencyMs?: number
  inputTokens?: number
  outputTokens?: number
}

// ---------- Build flavor and policy ----------

export interface FlavorLink {
  label: string
  url: string
}

/** Branding and defaults baked in at build time from config/oss or a private overlay folder. */
export interface FlavorInfo {
  id: string
  productName: string
  about: string
  /** Shown before first use, and again whenever its text changes. Plain text, paragraphs split by blank lines. */
  firstRunNotice: string | null
  rulesOfBehaviorUrl: string | null
  /** Shown in Settings, e.g. a web chat to use when an API isn't available. */
  links: FlavorLink[]
}

/**
 * Policy an administrator can lock. The build ships defaults; a system-wide, read-only
 * managed-settings.json (paths in docs/ARCHITECTURE.md) overrides them.
 */
export interface ManagedSettings {
  /** Presets left out of the "Add a provider" list. */
  hiddenPresets?: string[]
  /** Hide every preset marked publicCloud. */
  hidePublicCloud?: boolean
  /** If set, only these presets can be added. */
  allowedPresets?: string[]
  allowCustomProviders?: boolean
  /** Refuse to send anything to a provider that isn't allowed, even one set up earlier. */
  enforceAllowedProviders?: boolean
  /** Users can't change a preset's server address. */
  lockServerAddress?: boolean
  /** Use Chromium's network stack (OS certificate store, system proxy, smartcard client certificates) for provider calls. */
  useSystemNetwork?: boolean
  /** Values forced on every user; Settings shows them read-only. */
  settings?: Partial<Pick<AppSettings, 'customSystemPrompt' | 'theme' | 'mailHandler'>>
  /** More origin countries (ISO 3166 alpha-2) to leave out of local model suggestions. */
  excludeModelOrigins?: string[]
}

export interface AppInfo {
  version: string
  flavor: FlavorInfo
  /** Presets after the build overlay and policy are applied. */
  presets: ProviderPreset[]
  policy: ManagedSettings
  /** Where the system-wide policy file was read from, if one exists. */
  policyPath: string | null
  contacts: ContactsConfig
}

/** Everything a build flavor supplies. Produced at build time by scripts/flavor.ts. */
export interface FlavorBundle {
  flavor: FlavorInfo
  /** Presets added by the flavor (or replacing the built-ins when replacePresets is set). */
  presets: ProviderPreset[]
  replacePresets: boolean
  contacts: ContactsConfig
  models: ModelCatalog
  /** Build-time policy defaults. A system-wide managed-settings.json overrides them. */
  policy: ManagedSettings
}

// ---------- Usage ----------

export interface UsageRecord {
  ts: number
  providerId: string
  providerLabel: string
  model: string
  inputTokens: number
  outputTokens: number
  /** reported: the provider returned the counts; estimated: the app counted them. */
  source: 'reported' | 'estimated'
  kind: 'chat' | 'ingest' | 'test' | 'probe'
  sessionId: string | null
  latencyMs: number | null
  ok: boolean
}

export interface UsageRange {
  from: number
  to: number
}

/** What a UsageStatsProvider returns. Numbers the source doesn't offer are left out. */
export interface UsageStats {
  inputTokens?: number
  outputTokens?: number
  total?: number
  /** tokens: model tokens; provider-tokens: the provider's own billing unit (e.g. Ask Sage tokens); usd: money. */
  unit: 'tokens' | 'provider-tokens' | 'usd'
  /** Money spent, when the source reports it alongside tokens. */
  spendUsd?: number
  period: string
  source: 'ledger' | 'provider'
  note?: string
}

export interface UsageSummary {
  range: UsageRange
  byModel: Array<{ providerLabel: string; model: string; inputTokens: number; outputTokens: number; requests: number; estimated: number }>
  daily: Array<{ day: string; inputTokens: number; outputTokens: number }>
  totals: { inputTokens: number; outputTokens: number; requests: number }
  /** Provider-side numbers for each configured provider that offers them. */
  provider: Array<{ providerId: string; providerLabel: string; stats: UsageStats | null; error?: string }>
}

// ---------- Local models ----------

export interface CatalogModel {
  name: string
  developer: string
  /** ISO 3166 alpha-2 country of the organization that released (or fine-tuned) the model. */
  developer_country: string
  /** Country of the base model's developer. Same as developer_country for original models. */
  base_model_country: string
  license: string
  /** Approximate download size at 4-bit quantization, in GB. */
  sizeGb: number
  use: 'chat' | 'embedding' | 'speech-to-text' | 'text-to-speech'
  profiles: string[]
  /** Ollama pull tag, if there is one. Re-check before each release. */
  ollama?: string
  notes?: string
}

export interface ModelCatalog {
  /** Leave out models whose developer or base model comes from these countries. */
  exclude_origin: string[]
  /** If non-empty, only these model names are suggested. */
  approved: string[]
  profiles: Array<{ id: string; label: string; memory: string; minGb: number }>
  models: CatalogModel[]
}

export interface HardwareProfile {
  platform: string
  arch: string
  ramGb: number
  gpus: Array<{ vendor: string; name: string; vramGb: number | null }>
  appleSilicon: boolean
  /** Memory the suggestions are sized for. */
  usableGb: number
  profileId: string
  detail: string
}

export interface ModelSuggestions {
  hardware: HardwareProfile
  profile: ModelCatalog['profiles'][number] | null
  chat: CatalogModel[]
  supporting: CatalogModel[]
  /** Countries filtered out, for the explanation under the list. */
  excludedOrigins: string[]
}

// ---------- Contacts ----------

export interface Contact {
  id: string
  name: string
  title?: string
  organization?: string
  /** Also used as the Teams user principal name. */
  email?: string
  phone?: string
  /** SIP URI for Jabber calls, e.g. user@example.org. */
  sip?: string
  /** Jabber IM address. */
  jabber?: string
  slackTeamId?: string
  slackUserId?: string
  telegram?: string
  discordId?: string
  notes?: string
}

export type ContactChannelId =
  | 'teams-chat'
  | 'teams-call'
  | 'teams-video'
  | 'jabber-call'
  | 'jabber-im'
  | 'email'
  | 'slack'
  | 'phone'
  | 'telegram'
  | 'discord'

export interface ContactsConfig {
  channels: ContactChannelId[]
  /** teams.microsoft.com for commercial and GCC; GCC High uses gov.teams.microsoft.us. */
  teamsHost: string
  teamsTenantId: string | null
  /** Default Slack workspace or Enterprise Grid id, used when a contact has none. */
  slackTeamId: string | null
  /** ciscotel keeps Jabber calls from being captured by Teams; tel and sip are fallbacks. */
  jabberCallScheme: 'ciscotel' | 'tel' | 'sip'
  jabberImScheme: 'im' | 'xmpp'
}

export interface ContactLink {
  channel: ContactChannelId
  label: string
  url: string
}

// ---------- Client certificates ----------

export interface CertificateOption {
  fingerprint: string
  subject: string
  issuer: string
  validTo: string
  /** Key usage from the certificate, e.g. "Digital Signature". Helps tell PIV authentication and signing certificates apart. */
  keyUsage: string[]
}

export interface CertificateRequest {
  requestId: string
  host: string
  certificates: CertificateOption[]
}

// ---------- Org chart (read from the wiki's org unit and person pages) ----------

/** One entry on an org unit page: a person in a role, or a vacant post. */
export interface OrgMember {
  name: string
  nameAsShown?: string
  role?: string
  team?: string
  leader: boolean
  vacant: boolean
  /** Path of the person's page, when they have one. */
  person: string | null
  email?: string
  phone?: string
  mobile?: string
  note?: string
  source?: string
}

/** A page with `kind: org-unit` in its front matter. */
export interface OrgUnit {
  /** Page path, relative to the wiki root. */
  path: string
  /** File name without .md; how other pages link to it. */
  slug: string
  title: string
  code?: string
  /** Slug of the parent org unit, if it has one and that page exists. */
  parent: string | null
  division?: string
  successor?: string
  teams: Array<{ name: string; lead?: string; note?: string }>
  members: OrgMember[]
  contested: boolean
}

/** A page with `kind: person` in its front matter. */
export interface OrgPerson {
  path: string
  slug: string
  name: string
  /** Slug of their main org unit. */
  org: string | null
  alsoListed: string[]
  worksWith: string[]
  jobTitle?: string
  role?: string
  email?: string
  phone?: string
  office?: string
  employer?: string
  reportsTo?: string
  contested: boolean
}

export interface OrgChartData {
  units: OrgUnit[]
  people: OrgPerson[]
  /** Pages that say they are org units or people but whose front matter couldn't be read. */
  errors: Array<{ path: string; message: string }>
}

type DistributiveOmit<T, K extends keyof any> = T extends unknown ? Omit<T, K> : never
export type ChatEventBody = DistributiveOmit<ChatEvent, 'requestId'>
