import { describe, expect, it } from 'vitest'
import { listModels, streamChat } from '../src/main/providers'

function sse(events: string[]): Response {
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      const enc = new TextEncoder()
      // Split across chunk boundaries on purpose.
      const text = events.map((e) => `data: ${e}\n\n`).join('')
      for (let i = 0; i < text.length; i += 7) c.enqueue(enc.encode(text.slice(i, i + 7)))
      c.close()
    }
  })
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
}

describe('providers', () => {
  it('streams OpenAI-compatible chat and reads usage', async () => {
    let sent: any
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      sent = JSON.parse(String(init.body))
      return sse([
        JSON.stringify({ choices: [{ delta: { content: 'Hel' } }] }),
        JSON.stringify({ choices: [{ delta: { content: 'lo' } }] }),
        JSON.stringify({ choices: [], usage: { prompt_tokens: 12, completion_tokens: 2 } }),
        '[DONE]'
      ])
    }) as unknown as typeof fetch
    let text = ''
    const usage = await streamChat(
      { kind: 'openai-compatible', baseUrl: 'http://x/v1/', apiKey: 'k', model: 'm' },
      { system: 'sys', messages: [{ role: 'user', content: 'hi' }], onDelta: (t) => (text += t) },
      fetchImpl
    )
    expect(text).toBe('Hello')
    expect(usage).toEqual({ inputTokens: 12, outputTokens: 2 })
    expect(sent.messages[0]).toEqual({ role: 'system', content: 'sys' })
  })

  it('streams Anthropic messages', async () => {
    let headers: Record<string, string> = {}
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      headers = init.headers as Record<string, string>
      return sse([
        JSON.stringify({ type: 'message_start', message: { usage: { input_tokens: 30 } } }),
        JSON.stringify({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hi there' } }),
        JSON.stringify({ type: 'message_delta', usage: { output_tokens: 3 } })
      ])
    }) as unknown as typeof fetch
    let text = ''
    const usage = await streamChat(
      { kind: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', apiKey: 'sk', model: 'claude-sonnet-5-5' },
      { system: 's', messages: [{ role: 'user', content: 'hi' }], onDelta: (t) => (text += t) },
      fetchImpl
    )
    expect(text).toBe('Hi there')
    expect(usage).toEqual({ inputTokens: 30, outputTokens: 3 })
    expect(headers['x-api-key']).toBe('sk')
  })

  it('lists models from either response shape', async () => {
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ data: [{ id: 'b' }, { id: 'a', display_name: 'A' }] }))) as unknown as typeof fetch
    const models = await listModels({ kind: 'openai-compatible', baseUrl: 'http://x/v1', apiKey: null }, fetchImpl)
    expect(models.map((m) => m.id)).toEqual(['a', 'b'])
  })

  it('explains auth failures', async () => {
    const fetchImpl = (async () => new Response(JSON.stringify({ error: { message: 'bad key' } }), { status: 401 })) as unknown as typeof fetch
    await expect(listModels({ kind: 'openai-compatible', baseUrl: 'http://x', apiKey: 'no' }, fetchImpl)).rejects.toThrow(/401.*bad key.*API key/)
  })
})
