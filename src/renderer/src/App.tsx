import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Group, Panel, Separator, usePanelRef } from 'react-resizable-panels'
import type { AppInfo, AppSettings, DataNotice, FileNode, ProviderConfig } from '@shared/types'
import { findPreset } from '@shared/presets'
import Chat from './components/Chat'
import CertificatePicker from './components/CertificatePicker'
import ContactsPanel from './components/ContactsPanel'
import FirstRunNotice, { noticeId } from './components/FirstRunNotice'
import LocalModels from './components/LocalModels'
import UsagePanel from './components/UsagePanel'
import DocumentPane from './components/DocumentPane'
import FileTree from './components/FileTree'
import IngestPanel from './components/IngestPanel'
import TerminalPane from './components/TerminalPane'
import Settings from './components/Settings'
import WikiSwitcher from './components/WikiSwitcher'
import { WikiFiles, flattenTree } from './lib/wikilinks'
import { loadSessions, newSession, saveSessions, wikiName, type Session } from './lib/sessions'

function useDarkMode(theme: AppSettings['theme'] | undefined): boolean {
  const query = window.matchMedia('(prefers-color-scheme: dark)')
  const [systemDark, setSystemDark] = useState(query.matches)
  useEffect(() => {
    const fn = (e: MediaQueryListEvent): void => setSystemDark(e.matches)
    query.addEventListener('change', fn)
    return () => query.removeEventListener('change', fn)
  }, [query])
  return theme === 'dark' || (theme !== 'light' && systemDark)
}

/** Where this provider sends prompts, for the chat header. Presets can say it outright; otherwise it is inferred. */
function dataNotice(p: ProviderConfig | undefined): DataNotice | null {
  if (!p) return null
  const preset = findPreset(p.presetId)
  let notice: DataNotice
  if (preset?.dataNotice) notice = { ...preset.dataNotice }
  else if (preset?.local || /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(p.baseUrl))
    notice = { level: 'local', text: 'Stays on this computer' }
  else {
    let host = p.baseUrl
    try {
      host = new URL(p.baseUrl).host
    } catch {
      /* show the raw address */
    }
    notice = { level: 'external', text: `Sent to ${host}` }
  }
  if (p.modelCuiCapable === true) notice.text += ' · model reported CUI-capable'
  else if (p.modelCuiCapable === false) notice.text += ' · model not reported CUI-capable'
  return notice
}

export default function App(): React.JSX.Element {
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [showSettings, setShowSettings] = useState(false)
  const [panel, setPanel] = useState<'usage' | 'contacts' | 'models' | null>(null)
  const [tree, setTree] = useState<FileNode[]>([])
  // Chats belong to the wiki they were asked in; `wiki` records which one this list is for.
  const [chats, setChats] = useState<{ wiki: string | null; list: Session[] }>({ wiki: null, list: [newSession()] })
  const sessions = chats.list
  const setSessions = useCallback((fn: (all: Session[]) => Session[]) => setChats((c) => ({ ...c, list: fn(c.list) })), [])
  const [activeId, setActiveId] = useState(sessions[0].id)
  const [ingesting, setIngesting] = useState(false)
  const [tabs, setTabs] = useState<string[]>([])
  const [activeTab, setActiveTab] = useState<string | null>(null)
  const [ingestPaths, setIngestPaths] = useState<string[] | null>(null)
  const [dragging, setDragging] = useState(false)
  const leftPanel = usePanelRef()
  const docPanel = usePanelRef()
  const termPanel = usePanelRef()
  // The terminal mounts on first use and then stays mounted (hidden when collapsed) so its shell keeps running.
  const [terminalMounted, setTerminalMounted] = useState(false)
  const terminalOpenedOnce = useRef(false)
  const toggleTerminal = useCallback(() => {
    setTerminalMounted(true)
    const p = termPanel.current
    if (!p) return
    if (!p.isCollapsed()) return p.collapse()
    // The first time, open at a comfortable height; afterwards restore whatever the user dragged it to.
    if (terminalOpenedOnce.current) p.expand()
    else p.resize('35')
    terminalOpenedOnce.current = true
  }, [termPanel])
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.ctrlKey && !e.altKey && !e.metaKey && e.code === 'Backquote') {
        e.preventDefault()
        toggleTerminal()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [toggleTerminal])
  const dark = useDarkMode(settings?.theme)

  useEffect(() => {
    window.api.getSettings().then(setSettings)
    window.api.appInfo().then((i) => {
      setInfo(i)
      document.title = i.flavor.productName
    })
  }, [])

  const refreshTree = useCallback(() => {
    window.api.tree().then(setTree)
  }, [])
  useEffect(() => {
    refreshTree()
    return window.api.onKbChanged(refreshTree)
  }, [refreshTree, settings?.knowledgeBasePath])

  const wiki = settings?.knowledgeBasePath ?? null
  useEffect(() => {
    if (!wiki) return
    const loaded = loadSessions(wiki)
    const list = [newSession(), ...loaded]
    setChats({ wiki, list })
    setActiveId(list[0].id)
    setTabs([])
    setActiveTab(null)
  }, [wiki])
  useEffect(() => {
    if (chats.wiki) saveSessions(chats.wiki, chats.list)
  }, [chats])
  useEffect(
    () =>
      window.api.onIngestEvent((e) => {
        if (e.type === 'start') setIngesting(true)
        else if (e.type === 'finished') {
          setIngesting(false)
          refreshTree()
        }
      }),
    [refreshTree]
  )

  const switchWiki = async (path: string): Promise<void> => {
    if (path === wiki) return
    setSettings(await window.api.saveSettings({ knowledgeBasePath: path }))
  }
  const forgetWiki = async (path: string): Promise<void> => {
    setSettings(await window.api.saveSettings({ recentKnowledgeBases: (settings?.recentKnowledgeBases ?? []).filter((p) => p !== path) }))
  }
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark)
  }, [dark])

  const wikiFiles = useMemo(() => flattenTree(tree), [tree])
  const active = sessions.find((s) => s.id === activeId) ?? sessions[0]
  const activeProvider = settings?.providers.find((p) => p.id === settings.activeProviderId)
  const ready = !!activeProvider?.model

  const updateSession = useCallback(
    (id: string, update: (s: Session) => Session) => {
      setSessions((all) => all.map((x) => (x.id === id ? update(x) : x)))
    },
    [setSessions]
  )

  const openFile = useCallback(
    (path: string) => {
      setTabs((t) => (t.includes(path) ? t : [...t, path]))
      setActiveTab(path)
      if (docPanel.current?.isCollapsed()) docPanel.current.expand()
    },
    [docPanel]
  )

  const closeTab = (path: string): void => {
    setTabs((t) => {
      const next = t.filter((x) => x !== path)
      if (activeTab === path) setActiveTab(next[next.length - 1] ?? null)
      return next
    })
  }

  const startNewChat = (): void => {
    const s = newSession()
    setSessions((all) => [s, ...all.filter((x) => x.messages.length > 0)])
    setActiveId(s.id)
  }

  const ordered = useMemo(
    () => [...sessions].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt),
    [sessions]
  )

  const addSources = async (folders: boolean): Promise<void> => {
    const paths = await window.api.pickSources(folders)
    if (paths.length) setIngestPaths(paths)
  }

  if (!settings || !info) return <div className="pad muted">Loading…</div>

  const productName = info.flavor.productName
  const notice = info.flavor.firstRunNotice
  if (notice && settings.noticeAcknowledged !== noticeId(notice))
    return <FirstRunNotice info={info} onAccept={async () => setSettings(await window.api.saveSettings({ noticeAcknowledged: noticeId(notice) }))} />
  const where = dataNotice(activeProvider)

  if (!settings.knowledgeBasePath)
    return (
      <div className="welcome">
        <h1>Welcome to {productName}</h1>
        <p>
          Collect your documents in one place. An AI assistant reads them, writes an organised wiki for you, and answers questions with links
          back to the originals.
        </p>
        <ol>
          <li>Choose a folder for your knowledge base. A new, empty folder is best.</li>
          <li>Connect an AI provider, online or on your own computer.</li>
          <li>Drag documents into the window.</li>
        </ol>
        <button
          className="primary big"
          onClick={async () => {
            const p = await window.api.chooseKnowledgeBase()
            if (!p) return
            let next: AppSettings
            try {
              next = await window.api.saveSettings({ knowledgeBasePath: p })
            } catch (e) {
              if (!String(e).includes('CANCELLED')) alert(String((e as Error).message ?? e))
              return
            }
            setSettings(next)
            if (!next.providers.length) setShowSettings(true)
          }}
        >
          Choose a folder
        </button>
      </div>
    )

  return (
    <WikiFiles.Provider value={wikiFiles}>
    <div
      className={`app ${dragging ? 'dragging' : ''}`}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          setDragging(true)
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target || !e.relatedTarget) setDragging(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        setDragging(false)
        const paths = Array.from(e.dataTransfer.files)
          .map((f) => window.api.pathForFile(f))
          .filter(Boolean)
        if (!paths.length) return
        if (!ready) setShowSettings(true)
        else setIngestPaths(paths)
      }}
    >
      <header className="topbar">
        <button className="icon" title="Show or hide the sidebar" onClick={() => (leftPanel.current?.isCollapsed() ? leftPanel.current.expand() : leftPanel.current?.collapse())}>
          ☰
        </button>
        <span className="app-title">{productName}</span>
        <span className="muted">/</span>
        <span className="topbar-wiki" title={settings.knowledgeBasePath}>
          {wikiName(settings.knowledgeBasePath)}
        </span>
        <span className="grow" />
        <span className="muted small">{activeProvider ? `${activeProvider.label} · ${activeProvider.model ?? 'no model'}` : 'No AI provider'}</span>
        {where && (
          <span className={`notice-chip ${where.level}`} title="Where your questions and the wiki pages used to answer them are sent">
            {where.text}
          </span>
        )}
        <button onClick={() => setPanel('usage')}>Usage</button>
        {info.contacts.channels.length > 0 && <button onClick={() => setPanel('contacts')}>Contacts</button>}
        {!info.policy.disableTerminal && (
          <button className="icon" title="Show or hide the terminal (Ctrl+`)" onClick={toggleTerminal}>
            {'>_'}
          </button>
        )}
        <button onClick={() => setShowSettings(true)}>Settings</button>
        <button className="icon" title="Show or hide documents" onClick={() => (docPanel.current?.isCollapsed() ? docPanel.current.expand() : docPanel.current?.collapse())}>
          ▤
        </button>
      </header>

      <Group orientation="horizontal" className="workspace">
        <Panel id="left" panelRef={leftPanel} defaultSize="22" minSize="14" collapsible collapsedSize={0}>
          <div className="side-column">
          <WikiSwitcher settings={settings} locked={ingesting || ingestPaths !== null} onSwitch={switchWiki} onForget={forgetWiki} />
          <Group orientation="vertical" className="grow">
            <Panel id="sessions" defaultSize="40" minSize="15">
              <div className="side-section">
                <div className="side-head">
                  <span>Chats</span>
                  <button onClick={startNewChat}>+ New</button>
                </div>
                <div className="session-list">
                  {ordered.map((s) => (
                    <div key={s.id} className={`session ${s.id === active.id ? 'active' : ''}`} onClick={() => setActiveId(s.id)}>
                      <span className="grow ellipsis">{s.title}</span>
                      <button
                        className={`pin ${s.pinned ? 'on' : ''}`}
                        title={s.pinned ? 'Unpin' : 'Pin'}
                        onClick={(e) => {
                          e.stopPropagation()
                          updateSession(s.id, (x) => ({ ...x, pinned: !x.pinned }))
                        }}
                      >
                        ★
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </Panel>
            <Separator className="sep-h" />
            <Panel id="files" minSize="20">
              <div className="side-section">
                <div className="side-head">
                  <span>Files</span>
                  <button onClick={() => addSources(false)} title="Add files">+ Files</button>
                  <button onClick={() => addSources(true)} title="Add a folder">+ Folder</button>
                </div>
                <FileTree nodes={tree} activePath={activeTab} onOpen={openFile} />
              </div>
            </Panel>
          </Group>
          </div>
        </Panel>
        <Separator className="sep-v" />
        <Panel id="center" minSize="25">
          <Group orientation="vertical">
            <Panel id="chat" minSize="20">
              <Chat key={active.id} session={active} onChange={updateSession} onOpen={openFile} ready={ready} onOpenSettings={() => setShowSettings(true)} />
            </Panel>
            <Separator className="sep-h" />
            <Panel id="terminal" panelRef={termPanel} defaultSize="0" minSize="15" collapsible collapsedSize={0}>
              {terminalMounted && !info.policy.disableTerminal && (
                <TerminalPane wiki={settings.knowledgeBasePath} dark={dark} onHide={() => termPanel.current?.collapse()} />
              )}
            </Panel>
          </Group>
        </Panel>
        <Separator className="sep-v" />
        <Panel id="docs" panelRef={docPanel} defaultSize="34" minSize="18" collapsible collapsedSize={0}>
          <DocumentPane tabs={tabs} active={activeTab} onSelect={setActiveTab} onClose={closeTab} onOpen={openFile} dark={dark} />
        </Panel>
      </Group>

      {dragging && <div className="drop-hint">Drop to add to the “{wikiName(settings.knowledgeBasePath)}” wiki</div>}
      {showSettings && (
        <Settings
          info={info}
          settings={settings}
          onChange={setSettings}
          onClose={() => setShowSettings(false)}
          onShowLocalModels={() => {
            setShowSettings(false)
            setPanel('models')
          }}
        />
      )}
      {panel === 'usage' && <UsagePanel onClose={() => setPanel(null)} />}
      {panel === 'contacts' && <ContactsPanel config={info.contacts} settings={settings} onClose={() => setPanel(null)} />}
      {panel === 'models' && <LocalModels onClose={() => setPanel(null)} />}
      <CertificatePicker />
      {ingestPaths && (
        <IngestPanel
          root={settings.knowledgeBasePath}
          paths={ingestPaths}
          onOpen={(p) => {
            setIngestPaths(null)
            openFile(p)
          }}
          onClose={() => {
            setIngestPaths(null)
            refreshTree()
          }}
        />
      )}
    </div>
    </WikiFiles.Provider>
  )
}
