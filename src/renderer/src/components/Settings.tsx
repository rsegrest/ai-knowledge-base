import { useState } from 'react'
import type { AppSettings, ModelInfo, ProviderConfig, TestResult } from '@shared/types'
import { CUSTOM_PRESET_ID, PROVIDER_PRESETS, findPreset } from '@shared/presets'

interface Props {
  settings: AppSettings
  onChange: (s: AppSettings) => void
  onClose: () => void
}

function ProviderEditor({ cfg, settings, onChange }: { cfg: ProviderConfig; settings: AppSettings; onChange: (s: AppSettings) => void }): React.JSX.Element {
  const preset = findPreset(cfg.presetId)
  const [key, setKey] = useState('')
  const [models, setModels] = useState<ModelInfo[] | null>(null)
  const [busy, setBusy] = useState<'models' | 'test' | null>(null)
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null)

  const update = async (patch: Partial<ProviderConfig>): Promise<void> => {
    onChange(await window.api.saveSettings({ providers: settings.providers.map((p) => (p.id === cfg.id ? { ...p, ...patch } : p)) }))
  }

  const fetchModels = async (): Promise<void> => {
    setBusy('models')
    setStatus(null)
    try {
      const list = await window.api.listModels(cfg.id)
      setModels(list)
      setStatus({ ok: true, text: `Found ${list.length} model${list.length === 1 ? '' : 's'}.` })
      if (!cfg.model && list[0]) await update({ model: list[0].id })
    } catch (e) {
      setStatus({ ok: false, text: String((e as Error).message).replace(/^Error invoking remote method '[^']+': (Error: )?/, '') })
      if (preset?.suggestedModels) setModels(preset.suggestedModels.map((id) => ({ id })))
    } finally {
      setBusy(null)
    }
  }

  const test = async (): Promise<void> => {
    setBusy('test')
    const r: TestResult = await window.api.testProvider(cfg.id)
    const extra = r.ok && r.latencyMs ? ` ${(r.latencyMs / 1000).toFixed(1)}s` + (r.inputTokens ? `, ${r.inputTokens} tokens in, ${r.outputTokens ?? '?'} out.` : '.') : ''
    setStatus({ ok: r.ok, text: r.message + extra })
    setBusy(null)
  }

  const needsKey = preset ? preset.needsKey : true
  const modelOptions = models ?? (cfg.model ? [{ id: cfg.model }] : [])

  return (
    <div className="provider-editor">
      {preset?.hint && <p className="muted">{preset.hint}</p>}
      <label>
        Name
        <input value={cfg.label} onChange={(e) => update({ label: e.target.value })} />
      </label>
      <label>
        Server address
        <input value={cfg.baseUrl} onChange={(e) => update({ baseUrl: e.target.value })} spellCheck={false} />
      </label>
      {!preset && (
        <label>
          API style
          <select value={cfg.kind} onChange={(e) => update({ kind: e.target.value as ProviderConfig['kind'] })}>
            <option value="openai-compatible">OpenAI-compatible (most servers)</option>
            <option value="anthropic">Anthropic Messages API</option>
          </select>
        </label>
      )}
      <label>
        API key {needsKey ? '' : '(usually not needed)'}
        <div className="row">
          <input
            type="password"
            value={key}
            placeholder={cfg.hasKey ? 'Saved securely. Type to replace.' : 'Paste your key'}
            onChange={(e) => setKey(e.target.value)}
            spellCheck={false}
          />
          <button
            disabled={!key}
            onClick={async () => {
              onChange(await window.api.setApiKey(cfg.id, key.trim()))
              setKey('')
              setStatus({ ok: true, text: 'Key saved.' })
            }}
          >
            Save key
          </button>
          {cfg.hasKey && <button onClick={async () => onChange(await window.api.setApiKey(cfg.id, null))}>Remove</button>}
        </div>
        {preset?.docsUrl && (
          <a className="small" href={preset.docsUrl} target="_blank" rel="noreferrer">
            {needsKey ? 'Where do I get a key?' : 'Download and setup'}
          </a>
        )}
      </label>
      <label>
        Model
        <div className="row">
          {modelOptions.length ? (
            <select value={cfg.model ?? ''} onChange={(e) => update({ model: e.target.value })}>
              {!cfg.model && <option value="">Choose a model</option>}
              {modelOptions.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label ? `${m.label} (${m.id})` : m.id}
                </option>
              ))}
            </select>
          ) : (
            <input value={cfg.model ?? ''} placeholder="Fetch the list, or type a model name" onChange={(e) => update({ model: e.target.value || null })} />
          )}
          <button onClick={fetchModels} disabled={busy !== null}>
            {busy === 'models' ? 'Fetching…' : 'Fetch models'}
          </button>
        </div>
      </label>
      <div className="row">
        <button onClick={test} disabled={busy !== null || !cfg.model}>
          {busy === 'test' ? 'Testing…' : 'Test connection'}
        </button>
        <button
          className="danger"
          onClick={async () => {
            await window.api.setApiKey(cfg.id, null)
            const providers = settings.providers.filter((p) => p.id !== cfg.id)
            onChange(
              await window.api.saveSettings({
                providers,
                activeProviderId: settings.activeProviderId === cfg.id ? (providers[0]?.id ?? null) : settings.activeProviderId
              })
            )
          }}
        >
          Remove provider
        </button>
      </div>
      {status && <div className={status.ok ? 'ok' : 'error'}>{status.text}</div>}
    </div>
  )
}

export default function Settings({ settings, onChange, onClose }: Props): React.JSX.Element {
  const [selected, setSelected] = useState<string | null>(settings.activeProviderId ?? settings.providers[0]?.id ?? null)
  const [adding, setAdding] = useState('')
  const current = settings.providers.find((p) => p.id === selected)

  const addProvider = async (presetId: string): Promise<void> => {
    const preset = findPreset(presetId)
    const id = preset && !settings.providers.some((p) => p.id === preset.id) ? preset.id : crypto.randomUUID()
    const cfg: ProviderConfig = preset
      ? { id, presetId: preset.id, label: preset.label, kind: preset.kind, baseUrl: preset.baseUrl, hasKey: false, model: null }
      : { id, presetId: null, label: 'My server', kind: 'openai-compatible', baseUrl: 'http://localhost:8000/v1', hasKey: false, model: null }
    onChange(
      await window.api.saveSettings({
        providers: [...settings.providers, cfg],
        activeProviderId: settings.activeProviderId ?? id
      })
    )
    setSelected(id)
    setAdding('')
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-label="Settings">
        <div className="modal-head">
          <h2>Settings</h2>
          <button onClick={onClose}>Done</button>
        </div>

        <section>
          <h3>Knowledge base folder</h3>
          <div className="row">
            <code className="grow">{settings.knowledgeBasePath ?? 'Not chosen'}</code>
            <button
              onClick={async () => {
                const p = await window.api.chooseKnowledgeBase()
                if (!p) return
                try {
                  onChange(await window.api.saveSettings({ knowledgeBasePath: p }))
                } catch (e) {
                  if (!String(e).includes('CANCELLED')) alert(String((e as Error).message ?? e))
                }
              }}
            >
              Change…
            </button>
          </div>
        </section>

        <section>
          <h3>AI provider</h3>
          <div className="provider-layout">
            <div className="provider-list">
              {settings.providers.map((p) => (
                <div key={p.id} className={`provider-item ${p.id === selected ? 'selected' : ''}`} onClick={() => setSelected(p.id)}>
                  <input
                    type="radio"
                    name="active"
                    title="Use this provider"
                    checked={settings.activeProviderId === p.id}
                    onChange={async () => onChange(await window.api.saveSettings({ activeProviderId: p.id }))}
                  />
                  <div>
                    <div>{p.label}</div>
                    <div className="muted small">{p.model ?? 'no model chosen'}</div>
                  </div>
                </div>
              ))}
              <select value={adding} onChange={(e) => e.target.value && addProvider(e.target.value)}>
                <option value="">+ Add a provider…</option>
                <optgroup label="Online services">
                  {PROVIDER_PRESETS.filter((p) => !p.local).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="On this computer (private)">
                  {PROVIDER_PRESETS.filter((p) => p.local).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </optgroup>
                <option value={CUSTOM_PRESET_ID}>Custom server…</option>
              </select>
            </div>
            <div className="grow">
              {current ? (
                <ProviderEditor key={current.id} cfg={current} settings={settings} onChange={onChange} />
              ) : (
                <p className="muted">Add a provider to start. Online services need an API key; programs on your computer keep everything private.</p>
              )}
            </div>
          </div>
        </section>

        <section>
          <h3>Extra instructions</h3>
          <p className="muted small">Added to the built-in knowledge base instructions for every chat. For example: “I work on spacecraft thermal systems; keep answers short.”</p>
          <textarea
            rows={3}
            defaultValue={settings.customSystemPrompt}
            onBlur={async (e) => onChange(await window.api.saveSettings({ customSystemPrompt: e.target.value }))}
          />
        </section>
      </div>
    </div>
  )
}
