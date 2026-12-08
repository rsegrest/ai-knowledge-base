import { app, BrowserWindow, dialog, ipcMain, net, protocol, shell } from 'electron'
import { existsSync, watch, type FSWatcher } from 'node:fs'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { AppSettings, ChatEventBody, ChatRequest, IngestRequest, ProviderConfig, TestResult } from '@shared/types'
import { buildChatSystemPrompt } from '@shared/prompts'
import { getApiKey, getSettings, saveSettings, setApiKey } from './settings'
import { explainError, listModels, streamChat, type Connection } from './providers'
import { DEFAULT_FOLDERS } from '@shared/prompts'
import { buildWikiContext, createNewWiki, inspectFolder, listTree, readSchema, safeResolve } from './wiki/store'
import { ingest } from './wiki/ingest'
import { setupUserData } from './userData'

const here = dirname(fileURLToPath(import.meta.url))
setupUserData()
const FILE_SCHEME = 'kb-file'

protocol.registerSchemesAsPrivileged([
  { scheme: FILE_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }
])

let win: BrowserWindow | null = null
let watcher: FSWatcher | null = null
const running = new Map<string, AbortController>()

function kbRoot(): string {
  const root = getSettings().knowledgeBasePath
  if (!root) throw new Error('Choose a knowledge base folder first.')
  return root
}

function connectionFor(providerId?: string | null): { conn: Connection; cfg: ProviderConfig } {
  const s = getSettings()
  const cfg = s.providers.find((p) => p.id === (providerId ?? s.activeProviderId))
  if (!cfg) throw new Error('Set up an AI provider in Settings first.')
  return { cfg, conn: { kind: cfg.kind, baseUrl: cfg.baseUrl, apiKey: getApiKey(cfg.id), model: cfg.model } }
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
 * a folder with files but no wiki pages is only set up after the user agrees.
 */
async function prepareFolder(root: string): Promise<void> {
  const kind = inspectFolder(root)
  if (kind === 'wiki') return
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
    const s = getSettings()
    saveSettings({ providers: s.providers.map((p) => (p.id === providerId ? { ...p, hasKey: !!key } : p)) })
    return getSettings()
  })
  ipcMain.handle('provider:listModels', async (_e, providerId: string) => {
    const { conn } = connectionFor(providerId)
    try {
      return await listModels(conn)
    } catch (err) {
      throw new Error(explainError(err, conn.baseUrl))
    }
  })
  ipcMain.handle('provider:test', async (_e, providerId: string): Promise<TestResult> => {
    const { conn } = connectionFor(providerId)
    const started = Date.now()
    try {
      let reply = ''
      const usage = await streamChat(conn, {
        system: 'Reply with the single word: ready',
        messages: [{ role: 'user', content: 'Are you there?' }],
        maxTokens: 20,
        onDelta: (t) => (reply += t)
      })
      return {
        ok: true,
        message: `Connected. The model said “${reply.trim().slice(0, 60)}”.`,
        latencyMs: Date.now() - started,
        ...usage
      }
    } catch (err) {
      return { ok: false, message: explainError(err, conn.baseUrl) }
    }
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
    return root ? listTree(root) : []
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
    try {
      const { conn } = connectionFor()
      baseUrl = conn.baseUrl
      const root = getSettings().knowledgeBasePath
      // Retrieval uses the latest question plus the one before it, so follow-ups keep their topic.
      const users = req.messages.filter((m) => m.role === 'user')
      const query = users.slice(-2).map((m) => m.content).join('\n')
      const { context, sources } = root ? buildWikiContext(root, query) : { context: '', sources: [] }
      emit({ type: 'sources', sources })
      const system = buildChatSystemPrompt({
        schema: root ? readSchema(root) : '',
        wikiContext: context,
        custom: getSettings().customSystemPrompt
      })
      const usage = await streamChat(conn, {
        system,
        messages: req.messages,
        signal: ctrl.signal,
        onDelta: (text) => emit({ type: 'delta', text })
      })
      emit({ type: 'usage', ...usage })
      emit({ type: 'done' })
    } catch (err) {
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
      const { conn } = connectionFor()
      // Guard against documents landing in a different wiki than the one the user confirmed.
      if (req.root !== kbRoot()) throw new Error('The open wiki changed before adding started, so nothing was added. Please try again.')
      await ingest(req.root, req.paths, conn, req.note, (e) => send('ingest:event', e), ctrl.signal)
    } catch (err) {
      send('ingest:event', { type: 'finished', pagesWritten: [], errors: [(err as Error).message] })
    } finally {
      running.delete('ingest')
    }
  })
  ipcMain.handle('ingest:stop', () => running.get('ingest')?.abort())
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    title: 'AI Knowledge Base',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(here, '../preload/index.mjs'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
      plugins: true
    }
  })
  win.on('ready-to-show', () => win?.show())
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

app.whenReady().then(() => {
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

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
