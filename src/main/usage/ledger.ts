import { DatabaseSync } from 'node:sqlite'
import type { UsageRange, UsageRecord, UsageSummary } from '@shared/types'

/**
 * Local, per-request usage ledger (SQLite in the user-data folder). Holds metadata only:
 * when, which provider and model, token counts and whether they were reported or estimated.
 * Prompt and answer text are never stored. This is the source of truth for providers that
 * don't report usage themselves, and an audit trail of where requests went.
 */
export class UsageLedger {
  private db: DatabaseSync

  constructor(file: string) {
    this.db = new DatabaseSync(file)
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS usage (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts INTEGER NOT NULL,
        provider_id TEXT NOT NULL,
        provider_label TEXT NOT NULL,
        model TEXT NOT NULL,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        source TEXT NOT NULL CHECK (source IN ('reported', 'estimated')),
        kind TEXT NOT NULL,
        session_id TEXT,
        latency_ms INTEGER,
        ok INTEGER NOT NULL DEFAULT 1
      );
      CREATE INDEX IF NOT EXISTS usage_ts ON usage (ts);
    `)
  }

  record(r: UsageRecord): void {
    this.db
      .prepare(
        `INSERT INTO usage (ts, provider_id, provider_label, model, input_tokens, output_tokens, source, kind, session_id, latency_ms, ok)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(r.ts, r.providerId, r.providerLabel, r.model, Math.round(r.inputTokens), Math.round(r.outputTokens), r.source, r.kind, r.sessionId, r.latencyMs, r.ok ? 1 : 0)
  }

  list(range: UsageRange): UsageRecord[] {
    const rows = this.db.prepare('SELECT * FROM usage WHERE ts >= ? AND ts < ? ORDER BY ts').all(range.from, range.to) as Array<Record<string, any>>
    return rows.map((r) => ({
      ts: r.ts,
      providerId: r.provider_id,
      providerLabel: r.provider_label,
      model: r.model,
      inputTokens: r.input_tokens,
      outputTokens: r.output_tokens,
      source: r.source,
      kind: r.kind,
      sessionId: r.session_id ?? null,
      latencyMs: r.latency_ms ?? null,
      ok: !!r.ok
    }))
  }

  /** Token totals for one provider in a range, for the ledger-based UsageStatsProvider. */
  totals(range: UsageRange, providerId?: string): { inputTokens: number; outputTokens: number; requests: number } {
    const rows = this.list(range).filter((r) => !providerId || r.providerId === providerId)
    return rows.reduce((t, r) => ({ inputTokens: t.inputTokens + r.inputTokens, outputTokens: t.outputTokens + r.outputTokens, requests: t.requests + 1 }), {
      inputTokens: 0,
      outputTokens: 0,
      requests: 0
    })
  }

  summarize(range: UsageRange, timeZoneOffsetMinutes = new Date().getTimezoneOffset()): Omit<UsageSummary, 'provider'> {
    const rows = this.list(range)
    const byModel = new Map<string, UsageSummary['byModel'][number]>()
    const daily = new Map<string, UsageSummary['daily'][number]>()
    for (const r of rows) {
      const key = `${r.providerLabel}\n${r.model}`
      const m = byModel.get(key) ?? { providerLabel: r.providerLabel, model: r.model, inputTokens: 0, outputTokens: 0, requests: 0, estimated: 0 }
      m.inputTokens += r.inputTokens
      m.outputTokens += r.outputTokens
      m.requests += 1
      if (r.source === 'estimated') m.estimated += 1
      byModel.set(key, m)
      const day = new Date(r.ts - timeZoneOffsetMinutes * 60_000).toISOString().slice(0, 10)
      const d = daily.get(day) ?? { day, inputTokens: 0, outputTokens: 0 }
      d.inputTokens += r.inputTokens
      d.outputTokens += r.outputTokens
      daily.set(day, d)
    }
    return {
      range,
      byModel: [...byModel.values()].sort((a, b) => b.inputTokens + b.outputTokens - (a.inputTokens + a.outputTokens)),
      daily: [...daily.values()].sort((a, b) => a.day.localeCompare(b.day)),
      totals: this.totals(range)
    }
  }

  lastProbe(providerId: string, model: string): number | null {
    const row = this.db.prepare("SELECT MAX(ts) AS ts FROM usage WHERE kind = 'probe' AND provider_id = ? AND model = ?").get(providerId, model) as { ts: number | null } | undefined
    return row?.ts ?? null
  }

  toCsv(range: UsageRange): string {
    const esc = (v: unknown): string => {
      const s = v === null || v === undefined ? '' : String(v)
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
    }
    const head = ['timestamp', 'provider', 'model', 'input_tokens', 'output_tokens', 'source', 'kind', 'session_id', 'latency_ms', 'ok']
    const lines = this.list(range).map((r) =>
      [new Date(r.ts).toISOString(), r.providerLabel, r.model, r.inputTokens, r.outputTokens, r.source, r.kind, r.sessionId, r.latencyMs, r.ok ? 1 : 0].map(esc).join(',')
    )
    return [head.join(','), ...lines].join('\n') + '\n'
  }

  close(): void {
    this.db.close()
  }
}

/** Rough token count (about four characters per token) for when the provider reports none. */
export function estimateTokens(text: string): number {
  return estimateTokensFromChars(text.length)
}

export function estimateTokensFromChars(chars: number): number {
  return Math.ceil(chars / 4)
}

export function monthRange(now = new Date()): UsageRange {
  const from = new Date(now.getFullYear(), now.getMonth(), 1).getTime()
  const to = new Date(now.getFullYear(), now.getMonth() + 1, 1).getTime()
  return { from, to }
}
