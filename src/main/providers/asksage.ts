import type { ChatMessage, ModelInfo } from '@shared/types'
import type { Connection, StreamOptions, Usage } from './index'

/**
 * Ask Sage adapter. Ask Sage has its own REST API (not the OpenAI format):
 *   {instance}/server/get-models   model list (format=full adds display name, limits, CUI flag)
 *   {instance}/server/query        chat, request/response (no streaming)
 *   {instance}/server/tokenizer    token count for a text
 *   {instance}/server/count-monthly-tokens  this month's Ask Sage tokens, all apps
 *   {instance}/user/get-token-with-api-key  email + API key -> session token
 * Every call is authenticated with an `x-access-tokens` header. Errors usually come back
 * as HTTP 200 with a JSON body like {"status": 400, "response": "Token is invalid"}.
 * Docs: https://docs.asksage.ai/docs/v2/api-documentation/api-endpoints
 */

/** Session tokens from get-token-with-api-key, cached per server + email + key. */
const tokenCache = new Map<string, string>()

export function clearAskSageTokens(): void {
  tokenCache.clear()
}

function trimSlash(url: string): string {
  return url.replace(/\/+$/, '')
}

/** The server base is .../server; account calls live beside it at .../user. */
export function userBase(serverBase: string): string {
  const base = trimSlash(serverBase)
  return base.endsWith('/server') ? `${base.slice(0, -'/server'.length)}/user` : `${base}/../user`
}

class AskSageError extends Error {
  constructor(
    message: string,
    readonly authFailed = false
  ) {
    super(message)
  }
}

/** Reads an Ask Sage reply, turning both HTTP errors and in-body errors into exceptions. */
async function readBody(res: Response): Promise<any> {
  const text = await res.text()
  let body: any
  try {
    body = JSON.parse(text)
  } catch {
    if (!res.ok) throw new AskSageError(`The provider answered ${res.status}. ${text.slice(0, 300)}`, res.status === 401 || res.status === 403)
    throw new AskSageError(`Ask Sage sent an unexpected reply: ${text.slice(0, 200)}`)
  }
  const status = typeof body?.status === 'number' ? body.status : res.status
  if (!res.ok || status >= 400 || (body?.error && body.error !== null)) {
    const detail = String(body?.error?.message ?? body?.error ?? body?.response ?? body?.message ?? text).slice(0, 300)
    const authFailed = res.status === 401 || res.status === 403 || /token is invalid|expired|unauthori[sz]ed/i.test(detail)
    throw new AskSageError(
      `Ask Sage answered ${status}. ${detail}${authFailed ? ' Check the API key (and email, if you entered one).' : ''}`.trim(),
      authFailed
    )
  }
  return body
}

async function accessToken(c: Connection, fetchImpl: typeof fetch, refresh: boolean): Promise<string> {
  if (!c.apiKey) throw new AskSageError('Enter your Ask Sage API key in Settings first.', true)
  // Without an email the key is sent as the access token, which Ask Sage accepts on many deployments.
  if (!c.email) return c.apiKey
  const cacheKey = `${trimSlash(c.baseUrl)}\n${c.email}\n${c.apiKey}`
  const cached = tokenCache.get(cacheKey)
  if (cached && !refresh) return cached
  const res = await fetchImpl(`${userBase(c.baseUrl)}/get-token-with-api-key`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: c.email, api_key: c.apiKey })
  })
  const body = await readBody(res)
  const token = body?.response?.access_token ?? body?.access_token ?? (typeof body?.response === 'string' ? body.response : null)
  if (!token) throw new AskSageError('Ask Sage did not return a session token. Check the email and API key.', true)
  tokenCache.set(cacheKey, token)
  return token
}

/** Calls a /server endpoint, getting a fresh session token once if the cached one was refused. */
async function call(c: Connection, path: string, init: RequestInit, fetchImpl: typeof fetch): Promise<any> {
  const attempt = async (refresh: boolean): Promise<any> => {
    const token = await accessToken(c, fetchImpl, refresh)
    const res = await fetchImpl(`${trimSlash(c.baseUrl)}${path}`, {
      ...init,
      headers: { 'content-type': 'application/json', 'x-access-tokens': token, ...(init.headers as Record<string, string>) }
    })
    return readBody(res)
  }
  try {
    return await attempt(false)
  } catch (err) {
    if (err instanceof AskSageError && err.authFailed && c.email) return attempt(true)
    throw err
  }
}

export async function askSageListModels(c: Connection, fetchImpl: typeof fetch, exclude?: string): Promise<ModelInfo[]> {
  const body = await call(c, '/get-models?format=full', { method: 'POST' }, fetchImpl)
  const skip = exclude ? new RegExp(exclude, 'i') : null
  const rows: any[] = Array.isArray(body?.data) ? body.data : Array.isArray(body?.response) ? body.response : []
  return rows
    .map((r) => (typeof r === 'string' ? { id: r } : r))
    .filter((r) => r?.id)
    .filter((r) => !Array.isArray(r.capabilities) || r.capabilities.includes('text'))
    .filter((r) => !['retired', 'sunset', 'removed'].includes(String(r.deprecation?.state ?? '')))
    .filter((r) => !skip || !skip.test(r.id))
    .map(
      (r): ModelInfo => ({
        id: r.id,
        label: r.display_name && r.display_name !== r.id ? r.display_name : undefined,
        contextWindow: r.limits?.max_context,
        vendor: r.vendor,
        cuiCapable: typeof r.cui_capable === 'boolean' ? r.cui_capable : undefined
      })
    )
    .sort((a, b) => a.id.localeCompare(b.id))
}

/** Ask Sage's multi-turn format: the user's turns are "me", the model's are "gpt". */
export function toAskSageMessages(messages: ChatMessage[]): Array<{ user: 'me' | 'gpt'; message: string }> {
  return messages.map((m) => ({ user: m.role === 'user' ? 'me' : 'gpt', message: m.content }))
}

/** Some models send their reasoning followed by </think>; only the answer after it is shown. */
export function stripReasoning(text: string): string {
  const end = text.lastIndexOf('</think>')
  return (end >= 0 ? text.slice(end + '</think>'.length) : text).trim()
}

export interface AskSageUsage extends Usage {
  /** Ask Sage's own billing unit, which is not the same as model tokens. */
  providerTokens?: number
}

export async function askSageChat(c: Connection, opts: StreamOptions, fetchImpl: typeof fetch): Promise<AskSageUsage> {
  const body = await call(
    c,
    '/query',
    {
      method: 'POST',
      signal: opts.signal,
      body: JSON.stringify({
        message: toAskSageMessages(opts.messages),
        system_prompt: opts.system,
        model: c.model,
        // Keep the wiki out of Ask Sage datasets and turn off Ask Sage's own web search;
        // the app already grounds answers in the wiki.
        dataset: 'none',
        limit_references: 0,
        live: 0,
        temperature: 0
      })
    },
    fetchImpl
  )
  const text = stripReasoning(String(body?.message ?? ''))
  if (text) opts.onDelta(text)
  const tokens = body?.usage?.model_tokens
  return {
    inputTokens: typeof tokens?.prompt_tokens === 'number' ? tokens.prompt_tokens : undefined,
    outputTokens: typeof tokens?.completion_tokens === 'number' ? tokens.completion_tokens : undefined,
    providerTokens: typeof body?.usage?.asksage_tokens === 'number' ? body.usage.asksage_tokens : undefined
  }
}

/** Token count for a piece of text, from Ask Sage's tokenizer. */
export async function askSageCountTokens(c: Connection, content: string, fetchImpl: typeof fetch): Promise<number | null> {
  const body = await call(c, '/tokenizer', { method: 'POST', body: JSON.stringify({ content, model: c.model }) }, fetchImpl)
  const n = Number(body?.response)
  return Number.isFinite(n) ? n : null
}

/** Ask Sage tokens used this month across every app. Whether that is per user or per organization depends on the tenant. */
export async function askSageMonthlyTokens(c: Connection, fetchImpl: typeof fetch): Promise<number | null> {
  const body = await call(c, '/count-monthly-tokens', { method: 'GET' }, fetchImpl)
  const n = Number(body?.response)
  return Number.isFinite(n) ? n : null
}
