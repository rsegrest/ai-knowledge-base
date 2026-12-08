import type { AppSettings, ChatEvent, ChatRequest, FileNode, IngestEvent, IngestRequest, ModelInfo, TestResult } from './types'

/** Everything the renderer can ask the main process to do. Implemented in src/preload/index.ts. */
export interface Api {
  platform: string
  getSettings(): Promise<AppSettings>
  saveSettings(patch: Partial<AppSettings>): Promise<AppSettings>
  setApiKey(providerId: string, key: string | null): Promise<AppSettings>
  listModels(providerId: string): Promise<ModelInfo[]>
  testProvider(providerId: string): Promise<TestResult>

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
}
