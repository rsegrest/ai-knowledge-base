import type { ChatMessage, SourceRef } from '@shared/types'

export interface UiMessage extends ChatMessage {
  sources?: SourceRef[]
  /** Pages retrieval looked through for this answer. 0 = the wiki couldn't have been used. */
  pagesSearched?: number
  error?: string
  usage?: { inputTokens?: number; outputTokens?: number; estimated?: boolean }
}

export interface Session {
  id: string
  title: string
  messages: UiMessage[]
  pinned: boolean
  updatedAt: number
}

/** Chats used to be shared by every wiki; they now belong to the first wiki opened after upgrading. */
const LEGACY_KEY = 'akb.sessions.v1'
const keyFor = (wikiPath: string): string => `akb.sessions.v2:${wikiPath}`

/** Each wiki has its own chat history, so answers from one wiki never show up beside another. */
export function loadSessions(wikiPath: string): Session[] {
  try {
    const legacy = localStorage.getItem(LEGACY_KEY)
    if (legacy !== null && localStorage.getItem(keyFor(wikiPath)) === null) {
      localStorage.setItem(keyFor(wikiPath), legacy)
      localStorage.removeItem(LEGACY_KEY)
    }
    return JSON.parse(localStorage.getItem(keyFor(wikiPath)) ?? '[]')
  } catch {
    return []
  }
}

export function saveSessions(wikiPath: string, sessions: Session[]): void {
  localStorage.setItem(keyFor(wikiPath), JSON.stringify(sessions.filter((s) => s.messages.length).slice(0, 200)))
}

export function wikiName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path
}

export function newSession(): Session {
  return { id: crypto.randomUUID(), title: 'New chat', messages: [], pinned: false, updatedAt: Date.now() }
}

export function titleFrom(text: string): string {
  const t = text.replace(/\s+/g, ' ').trim()
  return t.length > 48 ? `${t.slice(0, 45)}…` : t || 'New chat'
}
