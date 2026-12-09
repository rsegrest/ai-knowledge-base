import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { UsageLedger, monthRange } from '../src/main/usage/ledger'
import { StatsCache, ledgerStats, liteLlmStats } from '../src/main/usage/stats'
import type { UsageRecord } from '../src/shared/types'

const rec = (over: Partial<UsageRecord>): UsageRecord => ({
  ts: Date.UTC(2026, 11, 3, 15),
  providerId: 'p1',
  providerLabel: 'Provider One',
  model: 'm1',
  inputTokens: 100,
  outputTokens: 10,
  source: 'reported',
  kind: 'chat',
  sessionId: 's',
  latencyMs: 900,
  ok: true,
  ...over
})

const ledger = (): UsageLedger => new UsageLedger(join(mkdtempSync(join(tmpdir(), 'akb-usage-')), 'usage.sqlite'))

describe('usage ledger', () => {
  it('summarizes by model and day, and counts estimated rows', () => {
    const l = ledger()
    l.record(rec({}))
    l.record(rec({ ts: Date.UTC(2026, 11, 4, 15), source: 'estimated', inputTokens: 50, outputTokens: 5 }))
    l.record(rec({ model: 'm2', providerLabel: 'Two', providerId: 'p2', inputTokens: 1000 }))
    l.record(rec({ ts: Date.UTC(2026, 10, 30, 15) })) // previous month
    const s = l.summarize({ from: Date.UTC(2026, 11, 1), to: Date.UTC(2027, 0, 1) }, 0)
    expect(s.totals).toEqual({ inputTokens: 1150, outputTokens: 25, requests: 3 })
    expect(s.byModel[0]).toMatchObject({ model: 'm2', requests: 1 })
    expect(s.byModel[1]).toMatchObject({ model: 'm1', requests: 2, estimated: 1, inputTokens: 150 })
    expect(s.daily.map((d) => d.day)).toEqual(['2026-12-03', '2026-12-04'])
    l.close()
  })

  it('exports CSV with metadata only', () => {
    const l = ledger()
    l.record(rec({ providerLabel: 'Has, comma' }))
    const csv = l.toCsv({ from: 0, to: Date.UTC(2030, 0, 1) })
    expect(csv.split('\n')[0]).toBe('timestamp,provider,model,input_tokens,output_tokens,source,kind,session_id,latency_ms,ok')
    expect(csv).toContain('"Has, comma",m1,100,10,reported,chat,s,900,1')
    l.close()
  })

  it('remembers the last daily probe per model', () => {
    const l = ledger()
    expect(l.lastProbe('p1', 'm1')).toBeNull()
    l.record(rec({ kind: 'probe', ts: 1234 }))
    expect(l.lastProbe('p1', 'm1')).toBe(1234)
    l.close()
  })

  it('backs the ledger UsageStatsProvider', async () => {
    const l = ledger()
    l.record(rec({}))
    l.record(rec({ providerId: 'other' }))
    const stats = await ledgerStats(l, 'p1').getUsage({ from: 0, to: Date.UTC(2030, 0, 1) })
    expect(stats).toMatchObject({ inputTokens: 100, outputTokens: 10, total: 110, unit: 'tokens', source: 'ledger' })
    l.close()
  })
})

describe('provider usage', () => {
  it('reads a LiteLLM-style daily activity report', async () => {
    let url = ''
    const fetchImpl = (async (u: string) => {
      url = u
      return new Response(JSON.stringify({ results: [], metadata: { total_spend: 0.45, total_prompt_tokens: 3776, total_completion_tokens: 5601, total_tokens: 9377 } }))
    }) as unknown as typeof fetch
    const s = await liteLlmStats({ kind: 'openai-compatible', baseUrl: 'https://gw.example.org/v1', apiKey: 'k' }, fetchImpl).getUsage({
      // Ranges are local months, as monthRange() builds them.
      from: new Date(2026, 11, 1).getTime(),
      to: new Date(2027, 0, 1).getTime()
    })
    expect(url).toBe('https://gw.example.org/user/daily/activity?start_date=2026-12-01&end_date=2026-12-31')
    expect(s).toMatchObject({ inputTokens: 3776, outputTokens: 5601, total: 9377, spendUsd: 0.45, source: 'provider' })
  })

  it('polls a provider at most every 15 minutes', async () => {
    const cache = new StatsCache()
    let calls = 0
    const load = async () => ({ total: ++calls, unit: 'tokens' as const, period: '', source: 'provider' as const })
    await cache.get('k', load, 0)
    await cache.get('k', load, 14 * 60_000)
    expect(calls).toBe(1)
    await cache.get('k', load, 16 * 60_000)
    expect(calls).toBe(2)
  })

  it('computes the calendar month', () => {
    const r = monthRange(new Date(2026, 11, 8))
    expect(new Date(r.from).getDate()).toBe(1)
    expect(new Date(r.to).getMonth()).toBe(0)
  })
})
