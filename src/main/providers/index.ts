import type { ChatMessage, ModelInfo, ProviderKind } from '@shared/types'
import { readSse } from './sse'
import { askSageChat, askSageListModels } from './asksage'

export interface Connection {
  kind: ProviderKind
  baseUrl: string
  apiKey: string | null
  model?: string | null
  /** Account email, for providers that exchange email + key for a session token (Ask Sage). */
  email?: string | null
  /** Regular expression of model ids to leave out of the model list. */
  excludeModels?: string
}

export interface StreamOptions {
  system: string
  messages: ChatMessage[]
  maxTokens?: number
  signal?: AbortSignal
  onDelta: (text: string) => void
}

export interface Usage {
  inputTokens?: number
  outputTokens?: number
  /** The provider's own billing unit, when it differs from model tokens (Ask Sage tokens). */
  providerTokens?: number
}

const ANTHROPIC_VERSION = '2023-06-01'

function trimSlash(url: string): string {
  return url.replace(/\/+$/, '')
}

function headers(c: Connection): Record<string, string> {
  const h: Record<string, string> = { 'content-type': 'application/json' }
  if (c.kind === 'anthropic') {
    h['anthropic-version'] = ANTHROPIC_VERSION
    if (c.apiKey) h['x-api-key'] = c.apiKey
  } else if (c.apiKey) {
    h['authorization'] = `Bearer ${c.apiKey}`
  }
  return h
}

async function failure(res: Response): Promise<Error> {
  let detail = ''
  try {
    const text = await res.text()
    try {
      const j = JSON.parse(text)
      detail = j?.error?.message ?? j?.message ?? j?.error ?? text
    } catch {
      detail = text
    }
  } catch {
    /* ignore */
  }
  const hint =
    res.status === 401 || res.status === 403
      ? ' Check that the API key is correct.'
      : res.status === 404
        ? ' Check the server address and model name.'
        : res.status === 429
          ? ' The provider is rate limiting; wait a moment and try again.'
          : ''
  return new Error(`The provider answered ${res.status}. ${String(detail).slice(0, 300)}${hint}`.trim())
}

/** Friendlier message for connection errors, which are the most common failure with local servers. */
export function explainError(err: unknown, baseUrl: string): string {
  const e = err as { name?: string; message?: string; cause?: { code?: string } }
  if (e?.name === 'AbortError') return 'Stopped.'
  const code = e?.cause?.code
  if (code === 'ECONNREFUSED')
    return `Couldn't reach ${baseUrl}. If this is a program on your computer (Ollama, LM Studio, llama.cpp), make sure it is running.`
  const msg = e?.message ?? ''
  if (code === 'ENOTFOUND' || /ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED/.test(msg))
    return `Couldn't find ${baseUrl}. Check the address and your internet connection (or VPN, for an internal server).`
  if (/ERR_CONNECTION_REFUSED/.test(msg))
    return `Couldn't reach ${baseUrl}. If this is a program on your computer (Ollama, LM Studio, llama.cpp), make sure it is running.`
  return e?.message ?? String(err)
}

export async function listModels(c: Connection, fetchImpl: typeof fetch = fetch): Promise<ModelInfo[]> {
  if (c.kind === 'asksage') return askSageListModels(c, fetchImpl, c.excludeModels)
  const url = `${trimSlash(c.baseUrl)}/models${c.kind === 'anthropic' ? '?limit=1000' : ''}`
  const res = await fetchImpl(url, { headers: headers(c) })
  if (!res.ok) throw await failure(res)
  const body = (await res.json()) as {
    data?: Array<{ id: string; display_name?: string; context_length?: number; name?: string }>
    models?: Array<{ id?: string; name?: string }>
  }
  const rows = body.data ?? body.models ?? []
  const skip = c.excludeModels ? new RegExp(c.excludeModels, 'i') : null
  return rows
    .map((m) => {
      const r = m as { id?: string; name?: string; display_name?: string; context_length?: number }
      return {
        id: (r.id ?? r.name ?? '').replace(/^models\//, ''),
        label: r.display_name,
        contextWindow: r.context_length
      }
    })
    .filter((m) => m.id && !skip?.test(m.id))
    .sort((a, b) => a.id.localeCompare(b.id))
}

export async function streamChat(
  c: Connection,
  opts: StreamOptions,
  fetchImpl: typeof fetch = fetch
): Promise<Usage> {
  if (!c.model) throw new Error('Pick a model in Settings first.')
  const base = trimSlash(c.baseUrl)
  const maxTokens = opts.maxTokens ?? 4096
  const usage: Usage = {}

  // Ask Sage answers in one piece, delivered as a single delta.
  if (c.kind === 'asksage') return askSageChat(c, opts, fetchImpl)

  if (c.kind === 'anthropic') {
    const res = await fetchImpl(`${base}/messages`, {
      method: 'POST',
      headers: headers(c),
      signal: opts.signal,
      body: JSON.stringify({
        model: c.model,
        max_tokens: maxTokens,
        system: opts.system,
        messages: opts.messages,
        stream: true
      })
    })
    if (!res.ok || !res.body) throw await failure(res)
    for await (const data of readSse(res.body)) {
      let ev: any
      try {
        ev = JSON.parse(data)
      } catch {
        continue
      }
      if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta') opts.onDelta(ev.delta.text)
      else if (ev.type === 'message_start') usage.inputTokens = ev.message?.usage?.input_tokens
      else if (ev.type === 'message_delta') usage.outputTokens = ev.usage?.output_tokens
      else if (ev.type === 'error') throw new Error(ev.error?.message ?? 'Provider error')
    }
    return usage
  }

  const res = await fetchImpl(`${base}/chat/completions`, {
    method: 'POST',
    headers: headers(c),
    signal: opts.signal,
    body: JSON.stringify({
      model: c.model,
      max_tokens: maxTokens,
      stream: true,
      stream_options: { include_usage: true },
      messages: [{ role: 'system', content: opts.system }, ...opts.messages]
    })
  })
  if (!res.ok || !res.body) throw await failure(res)
  for await (const data of readSse(res.body)) {
    if (data === '[DONE]') break
    let ev: any
    try {
      ev = JSON.parse(data)
    } catch {
      continue
    }
    if (ev.error) throw new Error(ev.error.message ?? 'Provider error')
    const text = ev.choices?.[0]?.delta?.content
    if (typeof text === 'string' && text) opts.onDelta(text)
    if (ev.usage) {
      usage.inputTokens = ev.usage.prompt_tokens
      usage.outputTokens = ev.usage.completion_tokens
    }
  }
  return usage
}

/** Non-interactive call: collects the streamed answer into one string. */
export async function complete(
  c: Connection,
  opts: Omit<StreamOptions, 'onDelta'>,
  fetchImpl: typeof fetch = fetch
): Promise<{ text: string; usage: Usage }> {
  let text = ''
  const usage = await streamChat(c, { ...opts, onDelta: (t) => (text += t) }, fetchImpl)
  return { text, usage }
}
