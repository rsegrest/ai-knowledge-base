import { useEffect, useRef, useState } from 'react'
import type { ChatEvent } from '@shared/types'
import Markdown from './Markdown'
import { titleFrom, type Session, type UiMessage } from '../lib/sessions'

interface Props {
  session: Session
  /** Functional update, so streamed chunks that arrive between renders are never lost. */
  onChange: (id: string, update: (s: Session) => Session) => void
  onOpen: (path: string) => void
  ready: boolean
  onOpenSettings: () => void
}

const STARTERS = [
  'What topics does my knowledge base cover?',
  'Summarise what I added most recently.',
  'Which documents mention deadlines or dates?'
]

export default function Chat({ session, onChange, onOpen, ready, onOpenSettings }: Props): React.JSX.Element {
  const [input, setInput] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)
  const busyRef = useRef<string | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const sessionId = session.id

  useEffect(() => {
    return window.api.onChatEvent((e: ChatEvent) => {
      if (e.requestId !== busyRef.current) return
      if (e.type === 'done' || e.type === 'error') {
        busyRef.current = null
        setBusyId(null)
      }
      onChange(sessionId, (s) => {
        const msgs = [...s.messages]
        const last = { ...msgs[msgs.length - 1] } as UiMessage
        if (e.type === 'delta') last.content += e.text
        else if (e.type === 'sources') {
          last.sources = e.sources
          last.pagesSearched = e.pagesSearched
        }
        else if (e.type === 'usage') last.usage = { inputTokens: e.inputTokens, outputTokens: e.outputTokens, estimated: e.estimated }
        else if (e.type === 'error') last.error = e.message
        msgs[msgs.length - 1] = last
        return { ...s, messages: msgs, updatedAt: Date.now() }
      })
    })
  }, [sessionId, onChange])

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight })
  }, [session.messages])

  const send = (text: string): void => {
    const content = text.trim()
    if (!content || busyId) return
    const requestId = crypto.randomUUID()
    const history = session.messages
      .filter((m) => !m.error && m.content)
      .map(({ role, content }) => ({ role, content }))
    const messages: UiMessage[] = [...session.messages, { role: 'user', content }, { role: 'assistant', content: '' }]
    onChange(sessionId, (s) => ({
      ...s,
      title: s.messages.length ? s.title : titleFrom(content),
      messages,
      updatedAt: Date.now()
    }))
    setInput('')
    busyRef.current = requestId
    setBusyId(requestId)
    window.api.sendChat({ requestId, sessionId, messages: [...history, { role: 'user', content }] })
  }

  return (
    <div className="chat">
      <div className="chat-scroll" ref={scroller}>
        {session.messages.length === 0 && (
          <div className="chat-empty">
            <h2>Ask your knowledge base</h2>
            <p>Answers come from your documents first, with links back to the original files.</p>
            {!ready ? (
              <button className="primary" onClick={onOpenSettings}>
                Set up an AI provider
              </button>
            ) : (
              <div className="starters">
                {STARTERS.map((s) => (
                  <button key={s} onClick={() => send(s)}>
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        {session.messages.map((m, i) => (
          <div key={i} className={`msg ${m.role}`}>
            {m.role === 'user' ? (
              <div className="bubble">{m.content}</div>
            ) : (
              <div className="answer">
                {m.content ? (
                  <Markdown text={m.content} base="" onOpen={onOpen} />
                ) : !m.error ? (
                  <div className="thinking">Looking through your knowledge base…</div>
                ) : null}
                {m.error && <div className="error">{m.error}</div>}
                {m.pagesSearched === 0 && (
                  <div className="notice external small">
                    No wiki pages were found in this folder, so this answer can’t come from your knowledge base. Check the folder in Settings, or
                    add documents.
                  </div>
                )}
                {m.pagesSearched !== undefined && m.pagesSearched > 0 && m.sources?.length === 0 && (
                  <div className="notice small">None of your {m.pagesSearched} wiki pages matched this question.</div>
                )}
                {m.sources && m.sources.length > 0 && (
                  <div className="sources">
                    <span>Pages consulted:</span>
                    {m.sources.map((s) => (
                      <button key={s.path} className="chip" onClick={() => onOpen(s.path)} title={s.path}>
                        {s.title}
                      </button>
                    ))}
                  </div>
                )}
                {m.usage && (m.usage.inputTokens || m.usage.outputTokens) ? (
                  <div className="usage">
                    {m.usage.estimated ? 'about ' : ''}
                    {m.usage.inputTokens ?? '?'} tokens in · {m.usage.outputTokens ?? '?'} out
                  </div>
                ) : null}
              </div>
            )}
          </div>
        ))}
      </div>
      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault()
          send(input)
        }}
      >
        <textarea
          value={input}
          placeholder={ready ? 'Ask a question… (Enter to send, Shift+Enter for a new line)' : 'Set up an AI provider in Settings to start.'}
          disabled={!ready}
          rows={3}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              send(input)
            }
          }}
        />
        {busyId ? (
          <button type="button" onClick={() => window.api.stopChat(busyId)}>
            Stop
          </button>
        ) : (
          <button type="submit" className="primary" disabled={!ready || !input.trim()}>
            Send
          </button>
        )}
      </form>
    </div>
  )
}
