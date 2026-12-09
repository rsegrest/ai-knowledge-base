import type {
  AppInfo, AppSettings, CertificateRequest, ChatEvent, ChatRequest, Contact, FileNode, IngestEvent, IngestRequest, ModelInfo,
  ModelSuggestions, TerminalEvent, TerminalStartRequest, TerminalStarted, TestResult, UsageRange, UsageSummary
} from './types'

/** Everything the renderer can ask the main process to do. Implemented in src/preload/index.ts. */
export interface Api {
  platform: string
  /** Build flavor, branding, the presets this user may add, and the policy in force. */
  appInfo(): Promise<AppInfo>
  getSettings(): Promise<AppSettings>
  saveSettings(patch: Partial<AppSettings>): Promise<AppSettings>
  setApiKey(providerId: string, key: string | null): Promise<AppSettings>
  /** Account email for providers that need one (Ask Sage). Stored encrypted with the key. */
  setProviderEmail(providerId: string, email: string | null): Promise<AppSettings>
  listModels(providerId: string): Promise<ModelInfo[]>
  testProvider(providerId: string): Promise<TestResult>
  /** Token count for text with the active provider: its tokenizer if it has one, otherwise an estimate. */
  countTokens(text: string): Promise<{ tokens: number; source: 'provider' | 'estimate' }>
  /** Ids of local runtime presets that answered on their default port. */
  detectLocalProviders(): Promise<string[]>

  chooseKnowledgeBase(): Promise<string | null>
  /** Which of these folders still exist (a wiki on an unplugged drive shows as missing). */
  foldersExist(paths: string[]): Promise<boolean[]>
  pickSources(folders: boolean): Promise<string[]>
  tree(): Promise<FileNode[]>
  readFile(rel: string): Promise<string>
  writeFile(rel: string, content: string): Promise<void>
  openExternal(rel: string): Promise<string>
  reveal(rel: string): Promise<void>
  onKbChanged(fn: () => void): () => void
  pathForFile(file: File): string

  sendChat(req: ChatRequest): Promise<void>
  stopChat(requestId: string): Promise<void>
  onChatEvent(fn: (e: ChatEvent) => void): () => void

  startIngest(req: IngestRequest): Promise<void>
  stopIngest(): Promise<void>
  onIngestEvent(fn: (e: IngestEvent) => void): () => void

  /** Starts a shell in the open wiki's folder (or the home folder). */
  terminalStart(req: TerminalStartRequest): Promise<TerminalStarted>
  terminalWrite(id: string, data: string): void
  terminalResize(id: string, cols: number, rows: number): void
  terminalKill(id: string): void
  onTerminalEvent(fn: (e: TerminalEvent) => void): () => void

  usageSummary(range?: UsageRange): Promise<UsageSummary>
  /** Saves the ledger for the range as CSV. Returns the file path, or null if cancelled. */
  exportUsageCsv(range?: UsageRange): Promise<string | null>
  /** One fixed one-line request to the active model to measure its cost. At most daily per model. */
  probeUsage(): Promise<TestResult>

  suggestLocalModels(): Promise<ModelSuggestions>

  listContacts(): Promise<Contact[]>
  saveContacts(list: Contact[]): Promise<Contact[]>
  importContacts(): Promise<{ list: Contact[]; added: number }>
  /** Opens a contact link (Teams, Jabber, mail, Slack...) in the installed app. */
  openContactLink(url: string): Promise<void>

  /** Opens a link the build ships (help pages, web chat). Other URLs are refused. */
  openAppLink(url: string): Promise<void>
  /** Signs out of web sessions and forgets remembered certificate choices. */
  clearBrowsingData(): Promise<void>

  onCertificateRequest(fn: (r: CertificateRequest) => void): () => void
  chooseCertificate(requestId: string, fingerprint: string | null, remember: boolean): Promise<void>
}
