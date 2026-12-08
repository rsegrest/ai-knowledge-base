import { describe, expect, it } from 'vitest'
import { askSageListModels, stripReasoning, toAskSageMessages, userBase } from '../src/main/providers/asksage'
import { listModels, streamChat } from '../src/main/providers'

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

describe('Ask Sage adapter', () => {
  it('sends the multi-turn format with the system prompt and reads model token usage', async () => {
    let url = ''
    let sent: any
    let headers: Record<string, string> = {}
    const fetchImpl = (async (u: string, init: RequestInit) => {
      url = u
      sent = JSON.parse(String(init.body))
      headers = init.headers as Record<string, string>
      return json({
        message: '\n\nBlue.',
        status: 200,
        usage: { asksage_tokens: 11, model_tokens: { prompt_tokens: 57, completion_tokens: 2, total_tokens: 59 } }
      })
    }) as unknown as typeof fetch
    let text = ''
    const usage = await streamChat(
      { kind: 'asksage', baseUrl: 'https://api.example.ai/server/', apiKey: 'tok', model: 'gpt-4.1' },
      {
        system: 'Use the wiki.',
        messages: [
          { role: 'user', content: 'Favorite color is blue.' },
          { role: 'assistant', content: 'Noted.' },
          { role: 'user', content: 'What is it?' }
        ],
        onDelta: (t) => (text += t)
      },
      fetchImpl
    )
    expect(url).toBe('https://api.example.ai/server/query')
    expect(headers['x-access-tokens']).toBe('tok')
    expect(sent).toMatchObject({ system_prompt: 'Use the wiki.', model: 'gpt-4.1', dataset: 'none', live: 0, limit_references: 0 })
    expect(sent.message).toEqual([
      { user: 'me', message: 'Favorite color is blue.' },
      { user: 'gpt', message: 'Noted.' },
      { user: 'me', message: 'What is it?' }
    ])
    expect(text).toBe('Blue.')
    expect(usage).toEqual({ inputTokens: 57, outputTokens: 2, providerTokens: 11 })
  })

  it('turns an in-body error (HTTP 200) into a clear failure', async () => {
    const fetchImpl = (async () => json({ response: 'Token is invalid [2]', status: 400 })) as unknown as typeof fetch
    await expect(
      streamChat({ kind: 'asksage', baseUrl: 'https://x/server', apiKey: 'bad', model: 'm' }, { system: '', messages: [{ role: 'user', content: 'hi' }], onDelta: () => {} }, fetchImpl)
    ).rejects.toThrow(/Token is invalid.*API key/)
  })

  it('exchanges email + API key for a session token, and refreshes it once when refused', async () => {
    const calls: string[] = []
    let issued = 0
    const fetchImpl = (async (u: string, init: RequestInit) => {
      calls.push(u)
      if (u.endsWith('/user/get-token-with-api-key')) {
        expect(JSON.parse(String(init.body))).toEqual({ email: 'me@example.org', api_key: 'key' })
        issued++
        return json({ status: 200, response: { access_token: `session-${issued}` } })
      }
      const token = (init.headers as Record<string, string>)['x-access-tokens']
      if (token === 'session-1') return json({ status: 400, response: 'Token is invalid' })
      return json({ status: 200, message: 'ok', usage: null })
    }) as unknown as typeof fetch
    let text = ''
    await streamChat(
      { kind: 'asksage', baseUrl: 'https://api.example.ai/server', apiKey: 'key', email: 'me@example.org', model: 'm' },
      { system: '', messages: [{ role: 'user', content: 'hi' }], onDelta: (t) => (text += t) },
      fetchImpl
    )
    expect(text).toBe('ok')
    expect(calls).toEqual([
      'https://api.example.ai/user/get-token-with-api-key',
      'https://api.example.ai/server/query',
      'https://api.example.ai/user/get-token-with-api-key',
      'https://api.example.ai/server/query'
    ])
  })

  it('lists text models with CUI flags and drops image and video models', async () => {
    const fetchImpl = (async () =>
      json({
        data: [
          { id: 'gpt-4.1-gov', display_name: 'GPT 4.1', capabilities: ['text', 'vision_input'], cui_capable: true, limits: { max_context: 1000 }, vendor: 'OpenAI' },
          { id: 'google-veo-3.1-fast', capabilities: ['text', 'video_input'], cui_capable: true },
          { id: 'old', capabilities: ['text'], deprecation: { state: 'retired' } },
          { id: 'embed-only', capabilities: ['embedding'] }
        ]
      })) as unknown as typeof fetch
    const models = await askSageListModels({ kind: 'asksage', baseUrl: 'https://x/server', apiKey: 'k' }, fetchImpl, 'veo|image')
    expect(models).toEqual([{ id: 'gpt-4.1-gov', label: 'GPT 4.1', contextWindow: 1000, vendor: 'OpenAI', cuiCapable: true }])
  })

  it('hides reasoning that some models print before </think>', () => {
    expect(stripReasoning('Let me think...\n</think>\n\nBANANA')).toBe('BANANA')
    expect(stripReasoning('\n\nplain')).toBe('plain')
  })

  it('maps roles and finds the user endpoint beside /server', () => {
    expect(toAskSageMessages([{ role: 'assistant', content: 'a' }])).toEqual([{ user: 'gpt', message: 'a' }])
    expect(userBase('https://api.example.ai/server/')).toBe('https://api.example.ai/user')
  })
})

describe('model list filtering', () => {
  it('applies a preset exclude pattern to OpenAI-compatible lists', async () => {
    const fetchImpl = (async () => json({ data: [{ id: 'gpt-4.1' }, { id: 'gemini-3.1-flash-image' }, { id: 'text-embedding-3-large' }] })) as unknown as typeof fetch
    const models = await listModels({ kind: 'openai-compatible', baseUrl: 'http://x/v1', apiKey: null, excludeModels: 'image|embedding' }, fetchImpl)
    expect(models.map((m) => m.id)).toEqual(['gpt-4.1'])
  })
})
