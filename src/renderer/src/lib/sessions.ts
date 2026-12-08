import type { ChatMessage, SourceRef } from '@shared/types'

export interface UiMessage extends ChatMessage {
  sources?: SourceRef[]
  error?: string
  usage?: { inputTokens?: number; outputTokens?: number }
}

export interface Session {
  id: string
  title: string
  messages: UiMessage[]
  pinned: boolean
  updatedAt: number
}

const KEY = 'akb.sessions.v1'

export function loadSessions(): Session[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]')
  } catch {
    return []
  }
}

export function saveSessions(sessions: Session[]): void {
  localStorage.setItem(KEY, JSON.stringify(sessions.slice(0, 200)))
}

export function newSession(): Session {
  return { id: crypto.randomUUID(), title: 'New chat', messages: [], pinned: false, updatedAt: Date.now() }
}

export function titleFrom(text: string): string {
  const t = text.replace(/\s+/g, ' ').trim()
  return t.length > 48 ? `${t.slice(0, 45)}…` : t || 'New chat'
}
