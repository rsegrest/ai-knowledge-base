import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { Api } from '@shared/api'
import type {
  AppInfo, AppSettings, CertificateRequest, ChatEvent, ChatRequest, Contact, FileNode, IngestEvent, IngestRequest, ModelInfo,
  ModelSuggestions, TerminalEvent, TerminalStartRequest, TerminalStarted, TestResult, UsageRange, UsageSummary
} from '@shared/types'

function on<T>(channel: string, fn: (payload: T) => void): () => void {
  const listener = (_e: unknown, payload: T): void => fn(payload)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const api: Api = {
  platform: process.platform,
  appInfo: (): Promise<AppInfo> => ipcRenderer.invoke('app:info'),
  getSettings: (): Promise<AppSettings> => ipcRenderer.invoke('settings:get'),
  saveSettings: (patch: Partial<AppSettings>): Promise<AppSettings> => ipcRenderer.invoke('settings:save', patch),
  setApiKey: (providerId: string, key: string | null): Promise<AppSettings> => ipcRenderer.invoke('provider:setKey', providerId, key),
  setProviderEmail: (providerId: string, email: string | null): Promise<AppSettings> => ipcRenderer.invoke('provider:setEmail', providerId, email),
  listModels: (providerId: string): Promise<ModelInfo[]> => ipcRenderer.invoke('provider:listModels', providerId),
  testProvider: (providerId: string): Promise<TestResult> => ipcRenderer.invoke('provider:test', providerId),
  countTokens: (text: string) => ipcRenderer.invoke('provider:countTokens', text),
  detectLocalProviders: (): Promise<string[]> => ipcRenderer.invoke('provider:detectLocal'),

  chooseKnowledgeBase: (): Promise<string | null> => ipcRenderer.invoke('kb:choose'),
  foldersExist: (paths: string[]): Promise<boolean[]> => ipcRenderer.invoke('kb:exists', paths),
  pickSources: (folders: boolean): Promise<string[]> => ipcRenderer.invoke('kb:pickSources', folders),
  tree: (): Promise<FileNode[]> => ipcRenderer.invoke('kb:tree'),
  readFile: (rel: string): Promise<string> => ipcRenderer.invoke('kb:read', rel),
  writeFile: (rel: string, content: string): Promise<void> => ipcRenderer.invoke('kb:write', rel, content),
  openExternal: (rel: string): Promise<string> => ipcRenderer.invoke('kb:openExternal', rel),
  reveal: (rel: string): Promise<void> => ipcRenderer.invoke('kb:reveal', rel),
  onKbChanged: (fn: () => void) => on('kb:changed', fn),
  /** Electron 32+ no longer exposes File.path; this is the supported way to get a dropped file's path. */
  pathForFile: (file: File): string => webUtils.getPathForFile(file),

  sendChat: (req: ChatRequest): Promise<void> => ipcRenderer.invoke('chat:send', req),
  stopChat: (requestId: string): Promise<void> => ipcRenderer.invoke('chat:stop', requestId),
  onChatEvent: (fn: (e: ChatEvent) => void) => on<ChatEvent>('chat:event', fn),

  startIngest: (req: IngestRequest): Promise<void> => ipcRenderer.invoke('ingest:start', req),
  stopIngest: (): Promise<void> => ipcRenderer.invoke('ingest:stop'),
  onIngestEvent: (fn: (e: IngestEvent) => void) => on<IngestEvent>('ingest:event', fn),

  terminalStart: (req: TerminalStartRequest): Promise<TerminalStarted> => ipcRenderer.invoke('terminal:start', req),
  // Keystrokes and resizes are fire-and-forget so typing never waits on a round trip.
  terminalWrite: (id: string, data: string): void => ipcRenderer.send('terminal:write', id, data),
  terminalResize: (id: string, cols: number, rows: number): void => ipcRenderer.send('terminal:resize', id, cols, rows),
  terminalKill: (id: string): void => ipcRenderer.send('terminal:kill', id),
  onTerminalEvent: (fn: (e: TerminalEvent) => void) => {
    const offData = on<TerminalEvent>('terminal:data', fn)
    const offExit = on<TerminalEvent>('terminal:exit', fn)
    return () => {
      offData()
      offExit()
    }
  },

  usageSummary: (range?: UsageRange): Promise<UsageSummary> => ipcRenderer.invoke('usage:summary', range),
  exportUsageCsv: (range?: UsageRange): Promise<string | null> => ipcRenderer.invoke('usage:exportCsv', range),
  probeUsage: (): Promise<TestResult> => ipcRenderer.invoke('usage:probe'),

  suggestLocalModels: (): Promise<ModelSuggestions> => ipcRenderer.invoke('models:suggest'),

  listContacts: (): Promise<Contact[]> => ipcRenderer.invoke('contacts:list'),
  saveContacts: (list: Contact[]): Promise<Contact[]> => ipcRenderer.invoke('contacts:save', list),
  importContacts: () => ipcRenderer.invoke('contacts:import'),
  openContactLink: (url: string): Promise<void> => ipcRenderer.invoke('contacts:open', url),

  openAppLink: (url: string): Promise<void> => ipcRenderer.invoke('app:openLink', url),
  clearBrowsingData: (): Promise<void> => ipcRenderer.invoke('app:clearBrowsingData'),

  onCertificateRequest: (fn: (r: CertificateRequest) => void) => on<CertificateRequest>('cert:request', fn),
  chooseCertificate: (requestId: string, fingerprint: string | null, remember: boolean): Promise<void> =>
    ipcRenderer.invoke('cert:choose', requestId, fingerprint, remember)
}

contextBridge.exposeInMainWorld('api', api)
