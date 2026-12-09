import { useEffect, useState } from 'react'
import type { AppInfo, AppSettings, ModelInfo, ProviderConfig, TestResult } from '@shared/types'
import { CUSTOM_PRESET_ID, findPreset } from '@shared/presets'

interface Props {
  info: AppInfo
  settings: AppSettings
  onChange: (s: AppSettings) => void
  onClose: () => void
  onShowLocalModels: () => void
}

const cleanError = (e: unknown): string => String((e as Error).message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

function ProviderEditor({ cfg, settings, info, onChange }: { cfg: ProviderConfig; settings: AppSettings; info: AppInfo; onChange: (s: AppSettings) => void }): React.JSX.Element {
  const preset = findPreset(cfg.presetId)
  const [key, setKey] = useState('')
  const [email, setEmail] = useState('')
  const [models, setModels] = useState<ModelInfo[] | null>(null)
  const [busy, setBusy] = useState<'models' | 'test' | null>(null)
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null)
  const addressLocked = !!preset && !!info.policy.lockServerAddress

  const update = async (patch: Partial<ProviderConfig>): Promise<void> => {
    onChange(await window.api.saveSettings({ providers: settings.providers.map((p) => (p.id === cfg.id ? { ...p, ...patch } : p)) }))
  }

  const chooseModel = async (id: string | null, list: ModelInfo[] | null = models): Promise<void> => {
    const m = list?.find((x) => x.id === id)
    await update({ model: id, modelCuiCapable: m?.cuiCapable ?? null })
  }

  const fetchModels = async (): Promise<void> => {
    setBusy('models')
    setStatus(null)
    try {
      const list = await window.api.listModels(cfg.id)
      setModels(list)
      setStatus({ ok: true, text: `Found ${list.length} model${list.length === 1 ? '' : 's'}.` })
      if (!cfg.model && list[0]) await chooseModel(list[0].id, list)
    } catch (e) {
      setStatus({ ok: false, text: cleanError(e) })
      if (preset?.suggestedModels) setModels(preset.suggestedModels.map((id) => ({ id })))
    } finally {
      setBusy(null)
    }
  }

  const test = async (): Promise<void> => {
    setBusy('test')
    const r: TestResult = await window.api.testProvider(cfg.id).catch((e) => ({ ok: false, message: cleanError(e) }))
    const extra = r.ok && r.latencyMs ? ` ${(r.latencyMs / 1000).toFixed(1)}s` + (r.inputTokens ? `, ${r.inputTokens} tokens in, ${r.outputTokens ?? '?'} out.` : '.') : ''
    setStatus({ ok: r.ok, text: r.message + extra })
    setBusy(null)
  }

  const needsKey = preset ? preset.needsKey : true
  const needsEmail = preset?.needsEmail ?? cfg.kind === 'asksage'
  const modelOptions = models ?? (cfg.model ? [{ id: cfg.model }] : [])
  const anyCui = modelOptions.some((m) => m.cuiCapable !== undefined)

  return (
    <div className="provider-editor">
      {preset?.hint && <p className="muted">{preset.hint}</p>}
      {preset?.dataNotice && <p className={`notice ${preset.dataNotice.level}`}>{preset.dataNotice.text}</p>}
      <label>
        Name
        <input value={cfg.label} onChange={(e) => update({ label: e.target.value })} />
      </label>
      <label>
        Server address {addressLocked && <span className="muted small">(set by your organization)</span>}
        <input value={addressLocked ? preset!.baseUrl : cfg.baseUrl} disabled={addressLocked} onChange={(e) => update({ baseUrl: e.target.value })} spellCheck={false} />
      </label>
      {!preset && (
        <label>
          API style
          <select value={cfg.kind} onChange={(e) => update({ kind: e.target.value as ProviderConfig['kind'] })}>
            <option value="openai-compatible">OpenAI-compatible (most servers)</option>
            <option value="anthropic">Anthropic Messages API</option>
            <option value="asksage">Ask Sage API</option>
          </select>
        </label>
      )}
      {needsEmail && (
        <label>
          Account email <span className="muted small">(leave empty if the key works on its own)</span>
          <div className="row">
            <input
              type="email"
              value={email}
              placeholder={cfg.hasEmail ? 'Saved securely. Type to replace.' : 'The email you sign in to the service with'}
              onChange={(e) => setEmail(e.target.value)}
              spellCheck={false}
            />
            <button
              disabled={!email}
              onClick={async () => {
                onChange(await window.api.setProviderEmail(cfg.id, email.trim()))
                setEmail('')
                setStatus({ ok: true, text: 'Email saved.' })
              }}
            >
              Save email
            </button>
            {cfg.hasEmail && <button onClick={async () => onChange(await window.api.setProviderEmail(cfg.id, null))}>Remove</button>}
          </div>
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
            <select value={cfg.model ?? ''} onChange={(e) => chooseModel(e.target.value)}>
              {!cfg.model && <option value="">Choose a model</option>}
              {modelOptions.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label ? `${m.label} (${m.id})` : m.id}
                  {m.cuiCapable === true ? ' · CUI-capable' : m.cuiCapable === false && anyCui ? ' · not CUI-capable' : ''}
                </option>
              ))}
            </select>
          ) : (
            <input value={cfg.model ?? ''} placeholder="Fetch the list, or type a model name" onChange={(e) => update({ model: e.target.value || null, modelCuiCapable: null })} />
          )}
          <button onClick={fetchModels} disabled={busy !== null}>
            {busy === 'models' ? 'Fetching…' : 'Fetch models'}
          </button>
        </div>
        {anyCui && (
          <span className="muted small">“CUI-capable” is what the provider reports about the model. Follow your organization’s rules for what you may send.</span>
        )}
      </label>
      <div className="row">
        <button onClick={test} disabled={busy !== null || !cfg.model}>
          {busy === 'test' ? 'Testing…' : 'Test connection'}
        </button>
        <button
          className="danger"
          onClick={async () => {
            await window.api.setApiKey(cfg.id, null)
            await window.api.setProviderEmail(cfg.id, null)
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

export default function Settings({ info, settings, onChange, onClose, onShowLocalModels }: Props): React.JSX.Element {
  const [selected, setSelected] = useState<string | null>(settings.activeProviderId ?? settings.providers[0]?.id ?? null)
  const [adding, setAdding] = useState('')
  const [running, setRunning] = useState<string[] | null>(null)
  const current = settings.providers.find((p) => p.id === selected)
  const presets = info.presets
  const allowCustom = info.policy.allowCustomProviders !== false
  const forced = info.policy.settings ?? {}

  // Show only the local programs that are actually running, once we know.
  useEffect(() => {
    window.api.detectLocalProviders().then(setRunning).catch(() => setRunning(null))
  }, [])
  const localPresets = presets.filter((p) => p.local)
  const localShown = running ? localPresets.filter((p) => running.includes(p.id)) : localPresets

  const addProvider = async (presetId: string): Promise<void> => {
    const preset = presets.find((p) => p.id === presetId)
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
                  {presets
                    .filter((p) => !p.local)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                </optgroup>
                {localPresets.length > 0 && (
                  <optgroup label={running && localShown.length === 0 ? 'On this computer (none running)' : 'On this computer (private)'}>
                    {(localShown.length ? localShown : localPresets).map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </optgroup>
                )}
                {allowCustom && <option value={CUSTOM_PRESET_ID}>Custom server…</option>}
              </select>
              <button className="small" onClick={onShowLocalModels}>
                Models for this computer…
              </button>
            </div>
            <div className="grow">
              {current ? (
                <ProviderEditor key={current.id} cfg={current} settings={settings} info={info} onChange={onChange} />
              ) : (
                <p className="muted">Add a provider to start. Online services need an API key; programs on your computer keep everything private.</p>
              )}
            </div>
          </div>
        </section>

        {info.flavor.links.length > 0 && (
          <section>
            <h3>Links</h3>
            <div className="row wrap">
              {info.flavor.links.map((l) => (
                <button key={l.url} onClick={() => window.api.openAppLink(l.url)} title={l.url}>
                  {l.label}
                </button>
              ))}
            </div>
          </section>
        )}

        <section>
          <h3>Extra instructions</h3>
          <p className="muted small">Added to the built-in knowledge base instructions for every chat. For example: “I work on spacecraft thermal systems; keep answers short.”</p>
          <textarea
            rows={3}
            defaultValue={settings.customSystemPrompt}
            disabled={forced.customSystemPrompt !== undefined}
            title={forced.customSystemPrompt !== undefined ? 'Set by your organization' : undefined}
            onBlur={async (e) => onChange(await window.api.saveSettings({ customSystemPrompt: e.target.value }))}
          />
        </section>

        <section>
          <h3>Email links</h3>
          <select
            value={settings.mailHandler}
            disabled={forced.mailHandler !== undefined}
            onChange={async (e) => onChange(await window.api.saveSettings({ mailHandler: e.target.value as AppSettings['mailHandler'] }))}
          >
            <option value="mailto">The computer’s default email app</option>
            <option value="ms-outlook">Always Outlook (helps on Macs where Apple Mail opens instead)</option>
          </select>
        </section>

        <section>
          <h3>Privacy</h3>
          <div className="row">
            <button
              onClick={async () => {
                await window.api.clearBrowsingData()
                onChange(await window.api.getSettings())
              }}
            >
              Sign out of web sessions
            </button>
            <span className="muted small">Clears sign-in cookies and remembered certificate choices.</span>
          </div>
        </section>

        <section className="muted small">
          {info.flavor.productName} {info.version}
          {info.flavor.id !== 'oss' && ` · ${info.flavor.id} build`}
          {info.policyPath && ` · Managed settings: ${info.policyPath}`}
          <p>{info.flavor.about}</p>
        </section>
      </div>
    </div>
  )
}
