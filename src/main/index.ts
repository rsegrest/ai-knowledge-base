import { app, BrowserWindow, dialog, ipcMain, net, protocol, session, shell } from 'electron'
import { existsSync, watch, type FSWatcher } from 'node:fs'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { dirname, extname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type {
  AppInfo, AppSettings, ChatEventBody, TerminalStartRequest, ChatRequest, Contact, IngestRequest, ProviderConfig, ProviderPreset, TestResult, UsageRange,
  UsageRecord, UsageSummary
} from '@shared/types'
import { DEFAULT_FOLDERS, buildChatSystemPrompt } from '@shared/prompts'
import { PROVIDER_PRESETS, findPreset } from '@shared/presets'
import { allowedPresets, providerAllowed } from '@shared/policy'
import { CONTACT_SCHEMES, contactsFromCsv, contactsFromVcard } from '@shared/contacts'
import { pickProfile, suggestModels } from '@shared/models'
import { getApiKey, getProviderEmail, getSettings, saveSettings, setApiKey, setForcedSettings, setProviderEmail } from './settings'
import { explainError, listModels, streamChat, type Connection, type Usage } from './providers'
import { askSageCountTokens, clearAskSageTokens } from './providers/asksage'
import { adoptNotesFolder, buildWikiContext, createNewWiki, inspectFolder, listWikiTree, readSchema, safeResolve } from './wiki/store'
import { localMonth } from '@shared/dates'
import { ingest } from './wiki/ingest'
import { setupUserData } from './userData'
import { killAllTerminals, killTerminal, resizeTerminal, startTerminal, writeTerminal } from './terminal'
import { loadPolicy } from './policy'
import { UsageLedger, estimateTokens, estimateTokensFromChars, monthRange } from './usage/ledger'
import { StatsCache, providerStats } from './usage/stats'
import { detectHardware } from './hardware'
import { loadContacts, mergeContacts, saveContacts } from './contacts'
import { describeCertificate, rankCertificates } from './certificates'

const here = dirname(fileURLToPath(import.meta.url))
setupUserData()
const FILE_SCHEME = 'kb-file'
const policy = loadPolicy()
setForcedSettings(policy.policy.settings)
const flavor = __FLAVOR_BUNDLE__.flavor
app.setName(flavor.productName)

protocol.registerSchemesAsPrivileged([
  { scheme: FILE_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }
])

let win: BrowserWindow | null = null
let watcher: FSWatcher | null = null
const running = new Map<string, AbortController>()
let ledger: UsageLedger | null = null
const statsCache = new StatsCache()

/** Provider calls go through Chromium's network stack when policy asks for it (OS certificate store, system proxy, smartcards). */
const providerFetch: typeof fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
  policy.policy.useSystemNetwork ? net.fetch(input instanceof URL ? input.toString() : (input as string), init) : fetch(input, init)) as typeof fetch

function presetsForUser(): ProviderPreset[] {
  return allowedPresets(PROVIDER_PRESETS, policy.policy)
}

function appInfo(): AppInfo {
  return {
    version: app.getVersion(),
    flavor,
    presets: presetsForUser(),
    policy: policy.policy,
    policyPath: policy.path,
    contacts: __FLAVOR_BUNDLE__.contacts
  }
}

function record(cfg: ProviderConfig, kind: UsageRecord['kind'], usage: Usage, sizes: { promptChars: number; replyChars: number; latencyMs: number | null }, ok: boolean, sessionId: string | null = null): { inputTokens: number; outputTokens: number; estimated: boolean } {
  const reported = typeof usage.inputTokens === 'number' || typeof usage.outputTokens === 'number'
  const inputTokens = usage.inputTokens ?? estimateTokensFromChars(sizes.promptChars)
  const outputTokens = usage.outputTokens ?? estimateTokensFromChars(sizes.replyChars)
  try {
    ledger?.record({
      ts: Date.now(), providerId: cfg.id, providerLabel: cfg.label, model: cfg.model ?? '', inputTokens, outputTokens,
      source: reported ? 'reported' : 'estimated', kind, sessionId, latencyMs: sizes.latencyMs, ok
    })
  } catch {
    /* The ledger must never break a chat. */
  }
  return { inputTokens, outputTokens, estimated: !reported }
}

function kbRoot(): string {
  const root = getSettings().knowledgeBasePath
  if (!root) throw new Error('Choose a knowledge base folder first.')
  return root
}

function connectionFor(providerId?: string | null): { conn: Connection; cfg: ProviderConfig } {
  const s = getSettings()
  const cfg = s.providers.find((p) => p.id === (providerId ?? s.activeProviderId))
  if (!cfg) throw new Error('Set up an AI provider in Settings first.')
  if (!providerAllowed(cfg, PROVIDER_PRESETS, policy.policy))
    throw new Error(`Your organization's settings don't allow sending to “${cfg.label}”. Choose another provider in Settings.`)
  const preset = findPreset(cfg.presetId)
  const baseUrl = policy.policy.lockServerAddress && preset ? preset.baseUrl : cfg.baseUrl
  return {
    cfg,
    conn: {
      kind: cfg.kind,
      baseUrl,
      apiKey: getApiKey(cfg.id),
      email: getProviderEmail(cfg.id),
      model: cfg.model,
      excludeModels: preset?.excludeModels
    }
  }
}

function send(channel: string, payload: unknown): void {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload)
}

/** Tells the renderer to refresh the file tree when anything changes on disk. */
function watchKnowledgeBase(): void {
  watcher?.close()
  watcher = null
  const root = getSettings().knowledgeBasePath
  if (!root) return
  let timer: NodeJS.Timeout | null = null
  try {
    watcher = watch(root, { recursive: true }, () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => send('kb:changed', null), 300)
    })
  } catch {
    /* Recursive watching isn't available everywhere; the tree still refreshes after app actions. */
  }
}

/**
 * Opening a folder never adds files to an existing wiki. An empty folder becomes a new wiki;
 * anything else that isn't clearly a wiki is only set up after the user agrees.
 */
async function prepareFolder(root: string): Promise<void> {
  const kind = inspectFolder(root)
  if (kind === 'wiki') return
  if (kind === 'notes') {
    // Markdown but no schema, index or wiki/ folder: a notes folder, or a code repo with a README.
    const { response } = await dialog.showMessageBox(win!, {
      type: 'question',
      buttons: ['Use as a wiki', 'Open without changes', 'Cancel'],
      defaultId: 1,
      cancelId: 2,
      message: 'This folder has markdown files but no wiki conventions or index.',
      detail:
        'Use as a wiki: adds SCHEMA.md, index.md and log.md so the assistant can maintain it. Your files are not changed.\n\n' +
        'Open without changes: chat reads the markdown files as they are. Nothing is added until you add a document.'
    })
    if (response === 2) throw new Error('CANCELLED')
    if (response === 0) adoptNotesFolder(root)
    return
  }
  if (kind === 'other') {
    const { response } = await dialog.showMessageBox(win!, {
      type: 'question',
      buttons: ['Start a new wiki here', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      message: 'This folder has files but no wiki pages.',
      detail: `Start a new wiki in it? This adds SCHEMA.md, index.md, log.md and the folders ${DEFAULT_FOLDERS.map((f) => `${f}/`).join(', ')}. Files already in the folder are not changed.`
    })
    if (response !== 0) throw new Error('CANCELLED')
  }
  createNewWiki(root)
}

function registerIpc(): void {
  ipcMain.handle('app:info', () => appInfo())

  ipcMain.handle('terminal:start', (e, req: TerminalStartRequest) => {
    if (policy.policy.disableTerminal) throw new Error('The terminal is turned off by your organisation\u2019s settings.')
    const sender = e.sender
    return startTerminal(req.id, { cwd: getSettings().knowledgeBasePath, cols: req.cols, rows: req.rows }, (channel, payload) => {
      if (!sender.isDestroyed()) sender.send(channel, payload)
    })
  })
  ipcMain.on('terminal:write', (_e, id: string, data: string) => writeTerminal(id, data))
  ipcMain.on('terminal:resize', (_e, id: string, cols: number, rows: number) => resizeTerminal(id, cols, rows))
  ipcMain.on('terminal:kill', (_e, id: string) => killTerminal(id))
  ipcMain.handle('settings:get', () => getSettings())
  ipcMain.handle('settings:save', async (_e, patch: Partial<AppSettings>) => {
    const before = getSettings().knowledgeBasePath
    const switching = patch.knowledgeBasePath !== undefined && patch.knowledgeBasePath !== before
    if (switching && running.has('ingest'))
      throw new Error('Documents are still being added to this wiki. Wait for that to finish, or stop it, before switching.')
    if (switching && patch.knowledgeBasePath) {
      if (!existsSync(patch.knowledgeBasePath)) throw new Error(`The folder ${patch.knowledgeBasePath} can't be found. Is the drive connected?`)
      await prepareFolder(patch.knowledgeBasePath)
      const recents = patch.recentKnowledgeBases ?? getSettings().recentKnowledgeBases
      patch = {
        ...patch,
        recentKnowledgeBases: [patch.knowledgeBasePath, ...recents.filter((p) => p !== patch.knowledgeBasePath)].slice(0, 12)
      }
    }
    const next = saveSettings(patch)
    if (switching) watchKnowledgeBase()
    return next
  })

  ipcMain.handle('provider:setKey', (_e, providerId: string, key: string | null) => {
    setApiKey(providerId, key)
    clearAskSageTokens()
    const s = getSettings()
    saveSettings({ providers: s.providers.map((p) => (p.id === providerId ? { ...p, hasKey: !!key } : p)) })
    return getSettings()
  })
  ipcMain.handle('provider:setEmail', (_e, providerId: string, email: string | null) => {
    setProviderEmail(providerId, email)
    clearAskSageTokens()
    const s = getSettings()
    saveSettings({ providers: s.providers.map((p) => (p.id === providerId ? { ...p, hasEmail: !!email } : p)) })
    return getSettings()
  })
  ipcMain.handle('provider:listModels', async (_e, providerId: string) => {
    const { conn } = connectionFor(providerId)
    try {
      return await listModels(conn, providerFetch)
    } catch (err) {
      throw new Error(explainError(err, conn.baseUrl))
    }
  })
  ipcMain.handle('provider:test', async (_e, providerId: string): Promise<TestResult> => {
    const { conn, cfg } = connectionFor(providerId)
    const started = Date.now()
    const system = 'Reply with the single word: ready'
    const question = 'Are you there?'
    try {
      let reply = ''
      const usage = await streamChat(
        conn,
        { system, messages: [{ role: 'user', content: question }], maxTokens: 20, onDelta: (t) => (reply += t) },
        providerFetch
      )
      const latencyMs = Date.now() - started
      const counted = record(cfg, 'test', usage, { promptChars: system.length + question.length, replyChars: reply.length, latencyMs }, true)
      return {
        ok: true,
        message: `Connected. The model said “${reply.trim().slice(0, 60)}”.`,
        latencyMs,
        inputTokens: counted.inputTokens,
        outputTokens: counted.outputTokens
      }
    } catch (err) {
      return { ok: false, message: explainError(err, conn.baseUrl) }
    }
  })
  /** Ask Sage's tokenizer, for an estimate before sending. Other providers get the local estimate. */
  ipcMain.handle('provider:countTokens', async (_e, text: string): Promise<{ tokens: number; source: 'provider' | 'estimate' }> => {
    try {
      const { conn } = connectionFor()
      if (conn.kind === 'asksage') {
        const n = await askSageCountTokens(conn, text, providerFetch)
        if (n !== null) return { tokens: n, source: 'provider' }
      }
    } catch {
      /* fall through to the local estimate */
    }
    return { tokens: estimateTokens(text), source: 'estimate' }
  })
  /** Local runtimes that answer on their default ports, so setup can offer only the ones installed. */
  ipcMain.handle('provider:detectLocal', async () => {
    const local = presetsForUser().filter((p) => p.local)
    const found = await Promise.all(
      local.map(async (p) => {
        try {
          const res = await fetch(`${p.baseUrl.replace(/\/+$/, '')}/models`, { signal: AbortSignal.timeout(1500) })
          return res.ok ? p.id : null
        } catch {
          return null
        }
      })
    )
    return found.filter((x): x is string => !!x)
  })

  ipcMain.handle('kb:choose', async () => {
    const r = await dialog.showOpenDialog(win!, {
      title: 'Choose or create a folder for your knowledge base',
      properties: ['openDirectory', 'createDirectory']
    })
    return r.canceled ? null : r.filePaths[0]
  })
  ipcMain.handle('kb:exists', (_e, paths: string[]) => paths.map((p) => existsSync(p)))
  ipcMain.handle('kb:pickSources', async (_e, folders: boolean) => {
    const r = await dialog.showOpenDialog(win!, {
      title: folders ? 'Add folders to the knowledge base' : 'Add files to the knowledge base',
      properties: folders ? ['openDirectory', 'multiSelections'] : ['openFile', 'multiSelections']
    })
    return r.canceled ? [] : r.filePaths
  })
  ipcMain.handle('kb:tree', () => {
    const root = getSettings().knowledgeBasePath
    return root ? listWikiTree(root) : []
  })
  ipcMain.handle('kb:read', (_e, rel: string) => readFile(safeResolve(kbRoot(), rel), 'utf8'))
  ipcMain.handle('kb:write', async (_e, rel: string, content: string) => {
    const abs = safeResolve(kbRoot(), rel)
    await mkdir(dirname(abs), { recursive: true })
    await writeFile(abs, content)
  })
  ipcMain.handle('kb:openExternal', (_e, rel: string) => shell.openPath(safeResolve(kbRoot(), rel)))
  ipcMain.handle('kb:reveal', (_e, rel: string) => shell.showItemInFolder(safeResolve(kbRoot(), rel)))

  ipcMain.handle('chat:send', async (_e, req: ChatRequest) => {
    const emit = (e: ChatEventBody): void => send('chat:event', { ...e, requestId: req.requestId })
    const ctrl = new AbortController()
    running.set(req.requestId, ctrl)
    let baseUrl = ''
    let cfgForLedger: ProviderConfig | null = null
    let promptChars = 0
    let replyChars = 0
    const started = Date.now()
    try {
      const { conn, cfg } = connectionFor()
      cfgForLedger = cfg
      baseUrl = conn.baseUrl
      const root = getSettings().knowledgeBasePath
      // Retrieval uses the latest question plus the one before it, so follow-ups keep their topic.
      const users = req.messages.filter((m) => m.role === 'user')
      const query = users.slice(-2).map((m) => m.content).join('\n')
      const { context, sources, pagesSearched } = root ? buildWikiContext(root, query) : { context: '', sources: [], pagesSearched: 0 }
      emit({ type: 'sources', sources, pagesSearched })
      const system = buildChatSystemPrompt({
        schema: root ? readSchema(root) : '',
        wikiContext: context,
        custom: getSettings().customSystemPrompt
      })
      promptChars = system.length + req.messages.reduce((n, m) => n + m.content.length, 0)
      const usage = await streamChat(
        conn,
        {
          system,
          messages: req.messages,
          signal: ctrl.signal,
          onDelta: (text) => {
            replyChars += text.length
            emit({ type: 'delta', text })
          }
        },
        providerFetch
      )
      const counted = record(cfg, 'chat', usage, { promptChars, replyChars, latencyMs: Date.now() - started }, true, req.sessionId ?? null)
      emit({ type: 'usage', ...counted })
      emit({ type: 'done' })
    } catch (err) {
      if (cfgForLedger && promptChars) record(cfgForLedger, 'chat', {}, { promptChars, replyChars, latencyMs: Date.now() - started }, false, req.sessionId ?? null)
      if (ctrl.signal.aborted) emit({ type: 'done' })
      else emit({ type: 'error', message: explainError(err, baseUrl) })
    } finally {
      running.delete(req.requestId)
    }
  })
  ipcMain.handle('chat:stop', (_e, requestId: string) => running.get(requestId)?.abort())

  ipcMain.handle('ingest:start', async (_e, req: IngestRequest) => {
    const ctrl = new AbortController()
    running.set('ingest', ctrl)
    try {
      const { conn, cfg } = connectionFor()
      // Guard against documents landing in a different wiki than the one the user confirmed.
      if (req.root !== kbRoot()) throw new Error('The open wiki changed before adding started, so nothing was added. Please try again.')
      await ingest(
        req.root,
        req.paths,
        conn,
        req.note,
        (e) => send('ingest:event', e),
        ctrl.signal,
        (usage, sizes) => record(cfg, 'ingest', usage, sizes, true),
        providerFetch
      )
    } catch (err) {
      send('ingest:event', { type: 'finished', pagesWritten: [], errors: [(err as Error).message] })
    } finally {
      running.delete('ingest')
    }
  })
  ipcMain.handle('ingest:stop', () => running.get('ingest')?.abort())

  // ---------- Usage ----------
  ipcMain.handle('usage:summary', async (_e, range?: UsageRange): Promise<UsageSummary> => {
    const r = range ?? monthRange()
    const base = ledger ? ledger.summarize(r) : { range: r, byModel: [], daily: [], totals: { inputTokens: 0, outputTokens: 0, requests: 0 } }
    const provider: UsageSummary['provider'] = []
    for (const cfg of getSettings().providers) {
      const source = findPreset(cfg.presetId)?.usageSource
      if (!source || !cfg.hasKey) continue
      try {
        const { conn } = connectionFor(cfg.id)
        const stats = providerStats(source, conn, providerFetch)
        if (!stats) continue
        // Polled when the panel opens, at most every 15 minutes per provider.
        provider.push({ providerId: cfg.id, providerLabel: cfg.label, stats: await statsCache.get(`${cfg.id}:${r.from}:${r.to}`, () => stats.getUsage(r)) })
      } catch (err) {
        provider.push({ providerId: cfg.id, providerLabel: cfg.label, stats: null, error: explainError(err, cfg.baseUrl) })
      }
    }
    return { ...base, provider }
  })
  ipcMain.handle('usage:exportCsv', async (_e, range?: UsageRange) => {
    const r = range ?? monthRange()
    const month = localMonth(new Date(r.from))
    const out = await dialog.showSaveDialog(win!, { title: 'Export usage', defaultPath: `usage-${month}.csv`, filters: [{ name: 'CSV', extensions: ['csv'] }] })
    if (out.canceled || !out.filePath) return null
    await writeFile(out.filePath, ledger?.toCsv(r) ?? '')
    return out.filePath
  })
  /**
   * Sends one fixed, one-line prompt to the active model and records what the provider reports,
   * so users can see what a minimal request costs. At most once a day per model.
   */
  ipcMain.handle('usage:probe', async (): Promise<TestResult> => {
    const { conn, cfg } = connectionFor()
    const last = ledger?.lastProbe(cfg.id, cfg.model ?? '')
    if (last && Date.now() - last < 24 * 3600_000)
      return { ok: false, message: `This model was measured ${new Date(last).toLocaleString()}. Measuring runs at most once a day.` }
    const system = 'Reply with exactly one word.'
    const question = 'Reply with exactly one word: pong'
    const started = Date.now()
    try {
      let reply = ''
      const usage = await streamChat(conn, { system, messages: [{ role: 'user', content: question }], maxTokens: 20, onDelta: (t) => (reply += t) }, providerFetch)
      const latencyMs = Date.now() - started
      const c = record(cfg, 'probe', usage, { promptChars: system.length + question.length, replyChars: reply.length, latencyMs }, true)
      const extra = usage.providerTokens !== undefined ? ` Ask Sage billed ${usage.providerTokens} Ask Sage tokens.` : ''
      return {
        ok: true,
        message: `A one-line request used ${c.inputTokens} tokens in and ${c.outputTokens} out${c.estimated ? ' (estimated; the provider reported none)' : ''}.${extra}`,
        latencyMs,
        inputTokens: c.inputTokens,
        outputTokens: c.outputTokens
      }
    } catch (err) {
      return { ok: false, message: explainError(err, conn.baseUrl) }
    }
  })

  // ---------- Local models ----------
  ipcMain.handle('models:suggest', async () => {
    const catalog = __FLAVOR_BUNDLE__.models
    const hw = await detectHardware()
    const picked = pickProfile(catalog, hw)
    return suggestModels(catalog, { ...hw, ...picked }, policy.policy.excludeModelOrigins ?? [])
  })

  // ---------- Contacts ----------
  ipcMain.handle('contacts:list', () => loadContacts())
  ipcMain.handle('contacts:save', (_e, list: Contact[]) => saveContacts(list))
  ipcMain.handle('contacts:import', async () => {
    const r = await dialog.showOpenDialog(win!, {
      title: 'Import contacts',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Contacts', extensions: ['csv', 'vcf'] }]
    })
    if (r.canceled) return { list: loadContacts(), added: 0 }
    let incoming: Contact[] = []
    for (const p of r.filePaths) {
      const text = await readFile(p, 'utf8')
      const newId = (): string => crypto.randomUUID()
      incoming = incoming.concat(extname(p).toLowerCase() === '.vcf' ? contactsFromVcard(text, newId) : contactsFromCsv(text, newId))
    }
    const merged = mergeContacts(loadContacts(), incoming)
    return { list: saveContacts(merged.list), added: merged.added }
  })
  ipcMain.handle('contacts:open', async (_e, url: string) => {
    let scheme = ''
    try {
      scheme = new URL(url).protocol
    } catch {
      throw new Error('That link is not valid.')
    }
    if (!CONTACT_SCHEMES.includes(scheme)) throw new Error(`Links starting with ${scheme} aren't allowed.`)
    try {
      await shell.openExternal(url)
    } catch {
      throw new Error(`No app on this computer handles ${scheme} links. Install or set up the app, or ask IT.`)
    }
  })

  // ---------- Links from the build (e.g. a web chat when an API isn't available) ----------
  ipcMain.handle('app:openLink', async (_e, url: string) => {
    const allowed = [...flavor.links.map((l) => l.url), flavor.rulesOfBehaviorUrl, ...PROVIDER_PRESETS.map((p) => p.docsUrl)].filter(Boolean)
    if (!allowed.includes(url) || !/^https:/.test(url)) throw new Error('That link is not allowed.')
    await shell.openExternal(url)
  })
  ipcMain.handle('app:clearBrowsingData', async () => {
    await session.defaultSession.clearStorageData({ storages: ['cookies'] })
    await session.defaultSession.clearAuthCache()
    clearAskSageTokens()
    saveSettings({ certificateChoices: {} })
  })

  ipcMain.handle('cert:choose', (_e, requestId: string, fingerprint: string | null, remember: boolean) => {
    const pending = certRequests.get(requestId)
    if (!pending) return
    certRequests.delete(requestId)
    const cert = pending.list.find((c) => c.fingerprint === fingerprint)
    if (cert && remember) saveSettings({ certificateChoices: { ...getSettings().certificateChoices, [pending.host]: cert.fingerprint } })
    pending.callback(cert)
  })
}

/**
 * Sites (or a provider gateway) that ask for a client certificate. Electron would silently pick the
 * first one, which on a PIV card is often the signing certificate rather than the authentication one.
 * The user picks instead, and the choice is remembered per host. The PIN prompt comes from the OS.
 */
const certRequests = new Map<string, { host: string; list: Electron.Certificate[]; callback: (cert?: Electron.Certificate) => void }>()

function handleClientCertificates(): void {
  app.on('select-client-certificate', (event, _webContents, url, list, callback) => {
    event.preventDefault()
    let host = url
    try {
      host = new URL(url).host
    } catch {
      /* keep the raw url */
    }
    const saved = getSettings().certificateChoices[host]
    const remembered = list.find((c) => c.fingerprint === saved)
    if (remembered) return callback(remembered)
    if (list.length === 0) return callback()
    if (!win || win.isDestroyed()) return callback(list[0])
    const requestId = crypto.randomUUID()
    certRequests.set(requestId, { host, list, callback })
    send('cert:request', { requestId, host, certificates: rankCertificates(list.map(describeCertificate)) })
  })
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    title: flavor.productName,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      // The preload is built as CommonJS so the renderer can run sandboxed.
      preload: join(here, '../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
      plugins: true
    }
  })
  win.on('ready-to-show', () => win?.show())
  // A reload or crash loses the page's terminals, so end their shells too.
  win.webContents.on('did-start-loading', killAllTerminals)
  win.webContents.on('render-process-gone', killAllTerminals)
  // Links in answers open in the user's browser, never inside the app window.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    if (url !== win?.webContents.getURL()) {
      e.preventDefault()
      if (/^https?:/.test(url)) shell.openExternal(url)
    }
  })
  if (!app.isPackaged && process.env['ELECTRON_RENDERER_URL']) win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  else win.loadFile(join(here, '../renderer/index.html'))
}

// The app never opens remote pages inside its own window, and refuses permission prompts it doesn't need.
app.on('web-contents-created', (_e, contents) => {
  contents.on('will-attach-webview', (e) => e.preventDefault())
  contents.session.setPermissionRequestHandler((_wc, permission, callback) => callback(permission === 'clipboard-sanitized-write'))
})
handleClientCertificates()

app.whenReady().then(() => {
  try {
    ledger = new UsageLedger(join(app.getPath('userData'), 'usage.sqlite'))
  } catch {
    /* Usage numbers are a convenience; the app works without them. */
  }
  // kb-file://local/<relative path> serves files from the knowledge base (images, PDFs) to the viewer.
  protocol.handle(FILE_SCHEME, (request) => {
    try {
      const rel = decodeURIComponent(new URL(request.url).pathname).replace(/^\/+/, '')
      return net.fetch(pathToFileURL(safeResolve(kbRoot(), rel)).toString())
    } catch {
      return new Response('Not found', { status: 404 })
    }
  })
  registerIpc()
  const root = getSettings().knowledgeBasePath
  if (root && !getSettings().recentKnowledgeBases.includes(root))
    saveSettings({ recentKnowledgeBases: [root, ...getSettings().recentKnowledgeBases] })
  watchKnowledgeBase()
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

// Shells die with the app; nothing keeps running in the background after it quits.
app.on('will-quit', killAllTerminals)

app.on('window-all-closed', () => {
  killAllTerminals()
  if (process.platform !== 'darwin') app.quit()
})
