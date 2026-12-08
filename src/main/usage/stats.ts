import type { ProviderUsageSource, UsageRange, UsageStats } from '@shared/types'
import type { Connection } from '../providers'
import { askSageMonthlyTokens } from '../providers/asksage'
import type { UsageLedger } from './ledger'

/** Anything that can report usage for a period. The ledger is always available as the fallback. */
export interface UsageStatsProvider {
  getUsage(range: UsageRange): Promise<UsageStats>
}

const period = (range: UsageRange): string => `${new Date(range.from).toISOString().slice(0, 10)} to ${new Date(range.to - 1).toISOString().slice(0, 10)}`

/** Counts kept by this app. Works for every provider, but only sees requests made from this app. */
export function ledgerStats(ledger: UsageLedger, providerId: string): UsageStatsProvider {
  return {
    async getUsage(range) {
      const t = ledger.totals(range, providerId)
      return { inputTokens: t.inputTokens, outputTokens: t.outputTokens, total: t.inputTokens + t.outputTokens, unit: 'tokens', period: period(range), source: 'ledger' }
    }
  }
}

/** Ask Sage's count-monthly-tokens: this calendar month, every app (web UI included), in Ask Sage tokens. */
export function askSageStats(conn: Connection, fetchImpl: typeof fetch): UsageStatsProvider {
  return {
    async getUsage() {
      const total = await askSageMonthlyTokens(conn, fetchImpl)
      if (total === null) throw new Error('Ask Sage did not return a monthly token count.')
      const now = new Date()
      return {
        total,
        unit: 'provider-tokens',
        period: `${now.toLocaleString('en-US', { month: 'long', year: 'numeric' })} (Ask Sage’s count, every app)`,
        source: 'provider',
        note: 'Ask Sage tokens are a billing unit, not the same as model tokens.'
      }
    }
  }
}

/** LiteLLM-style gateways (/user/daily/activity), authenticated with the same API key. */
export function liteLlmStats(conn: Connection, fetchImpl: typeof fetch): UsageStatsProvider {
  return {
    async getUsage(range) {
      const root = conn.baseUrl.replace(/\/+$/, '').replace(/\/v1$/, '')
      const day = (ms: number): string => new Date(ms).toISOString().slice(0, 10)
      const url = `${root}/user/daily/activity?start_date=${day(range.from)}&end_date=${day(range.to - 1)}`
      const res = await fetchImpl(url, { headers: { authorization: `Bearer ${conn.apiKey ?? ''}` } })
      if (!res.ok) throw new Error(`The usage report answered ${res.status}.`)
      const m = ((await res.json()) as { metadata?: Record<string, number> }).metadata
      if (!m) throw new Error('The usage report had no totals.')
      return {
        inputTokens: m.total_prompt_tokens,
        outputTokens: m.total_completion_tokens,
        total: m.total_tokens,
        spendUsd: m.total_spend,
        unit: 'tokens',
        period: period(range),
        source: 'provider',
        note: 'Reported by the provider for your account, including use outside this app.'
      }
    }
  }
}

/** Remembers provider answers so opening the usage panel repeatedly doesn't poll more than every 15 minutes. */
export class StatsCache {
  private entries = new Map<string, { at: number; stats: UsageStats }>()
  constructor(private maxAgeMs = 15 * 60_000) {}

  async get(key: string, load: () => Promise<UsageStats>, now = Date.now()): Promise<UsageStats> {
    const hit = this.entries.get(key)
    if (hit && now - hit.at < this.maxAgeMs) return hit.stats
    const stats = await load()
    this.entries.set(key, { at: now, stats })
    return stats
  }
}

export function providerStats(source: ProviderUsageSource | undefined, conn: Connection, fetchImpl: typeof fetch): UsageStatsProvider | null {
  if (source === 'asksage-monthly') return askSageStats(conn, fetchImpl)
  if (source === 'litellm-key') return liteLlmStats(conn, fetchImpl)
  return null
}
