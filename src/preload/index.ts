import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { Api } from '@shared/api'
import type { AppSettings, ChatEvent, ChatRequest, FileNode, IngestEvent, IngestRequest, ModelInfo, TestResult } from '@shared/types'

function on<T>(channel: string, fn: (payload: T) => void): () => void {
  const listener = (_e: unknown, payload: T): void => fn(payload)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const api: Api = {
  platform: process.platform,
  getSettings: (): Promise<AppSettings> => ipcRenderer.invoke('settings:get'),
  saveSettings: (patch: Partial<AppSettings>): Promise<AppSettings> => ipcRenderer.invoke('settings:save', patch),
  setApiKey: (providerId: string, key: string | null): Promise<AppSettings> => ipcRenderer.invoke('provider:setKey', providerId, key),
  listModels: (providerId: string): Promise<ModelInfo[]> => ipcRenderer.invoke('provider:listModels', providerId),
  testProvider: (providerId: string): Promise<TestResult> => ipcRenderer.invoke('provider:test', providerId),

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
  onIngestEvent: (fn: (e: IngestEvent) => void) => on<IngestEvent>('ingest:event', fn)
}

contextBridge.exposeInMainWorld('api', api)
