/** Wire format for every provider. Adapters translate to and from it. */
export type ProviderKind = 'anthropic' | 'openai-compatible'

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
}

export interface ModelInfo {
  id: string
  label?: string
  contextWindow?: number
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
}

export type ChatEvent =
  | { requestId: string; type: 'sources'; sources: SourceRef[] }
  | { requestId: string; type: 'delta'; text: string }
  | { requestId: string; type: 'usage'; inputTokens?: number; outputTokens?: number }
  | { requestId: string; type: 'done' }
  | { requestId: string; type: 'error'; message: string }

export interface FileNode {
  name: string
  /** Relative to the knowledge base root, forward slashes. */
  path: string
  isDir: boolean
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

type DistributiveOmit<T, K extends keyof any> = T extends unknown ? Omit<T, K> : never
export type ChatEventBody = DistributiveOmit<ChatEvent, 'requestId'>
