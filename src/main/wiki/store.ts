import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync, appendFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import type { FileNode, SourceRef } from '@shared/types'
import { DEFAULT_FOLDERS, DEFAULT_SCHEMA } from '@shared/prompts'

/** Created only when starting a brand-new wiki in an empty folder. */
export const DEFAULT_SCHEMA_FILE = 'SCHEMA.md'
/** Conventions files, read in this order when a wiki has more than one. */
export const SCHEMA_CANDIDATES = ['SCHEMA.md', 'CLAUDE.md', 'AGENTS.md']
const RAW_CANDIDATES = ['raw', 'sources', 'raw-sources', '_raw']
/** Marks an index.md the app wrote itself. Any other index.md is the user's and is never rebuilt. */
export const MANAGED_INDEX_MARKER = 'This file is rebuilt by the app'
const IGNORED_DIRS = new Set(['node_modules', '.git', '.obsidian', '.trash'])

export const toPosix = (p: string): string => p.split(sep).join('/')

/** Resolve a knowledge-base-relative path, refusing anything that escapes the root. */
export function safeResolve(root: string, rel: string): string {
  const abs = resolve(root, rel)
  const r = relative(resolve(root), abs)
  if (r.startsWith('..') || resolve(r) === r) throw new Error(`Path is outside the knowledge base: ${rel}`)
  return abs
}

/**
 * Where things live in one wiki. New wikis use the top level (SCHEMA.md, index.md, log.md,
 * raw/, concepts/, entities/ ...), but older app-made wikis keep pages in wiki/ and others use
 * CLAUDE.md or AGENTS.md. Everything here is relative to the root, with forward slashes.
 */
export interface Layout {
  /** Folder holding the pages: 'wiki' or '' for the root itself. */
  wikiDir: string
  rawDir: string
  indexFile: string
  logFile: string
  /** Conventions files that exist, in reading order. */
  schemaFiles: string[]
  /** True only when index.md is missing or was written by this app. */
  managedIndex: boolean
  /** The wiki links pages with [[wikilinks]] (Obsidian style) rather than [text](path.md). */
  wikilinks: boolean
}

const join2 = (dir: string, name: string): string => (dir ? `${dir}/${name}` : name)

function entries(abs: string): string[] {
  try {
    return readdirSync(abs)
  } catch {
    return []
  }
}

const isDir = (abs: string): boolean => {
  try {
    return statSync(abs).isDirectory()
  } catch {
    return false
  }
}

/** Finds a file in a folder ignoring case, returning its real name. */
function findName(dirAbs: string, name: string): string | null {
  const lower = name.toLowerCase()
  return entries(dirAbs).find((e) => e.toLowerCase() === lower) ?? null
}

/** Any markdown below this folder (skipping raw sources and hidden folders)? */
function hasMarkdown(abs: string, skip: Set<string>, depth = 0): boolean {
  if (depth > 6) return false
  for (const name of entries(abs)) {
    if (name.startsWith('.') || IGNORED_DIRS.has(name) || (depth === 0 && skip.has(name))) continue
    const child = join(abs, name)
    if (isDir(child)) {
      if (hasMarkdown(child, skip, depth + 1)) return true
    } else if (name.toLowerCase().endsWith('.md')) return true
  }
  return false
}

export function detectLayout(root: string): Layout {
  const rawDir = RAW_CANDIDATES.find((d) => isDir(join(root, d))) ?? 'raw'
  const wikiAbs = join(root, 'wiki')
  const wikiHasPages = isDir(wikiAbs) && hasMarkdown(wikiAbs, new Set(['index.md', 'log.md']))
  const rootSkip = new Set([rawDir, 'wiki', ...SCHEMA_CANDIDATES, 'README.md'])
  const rootHasPages = !!findName(root, 'index.md') || hasMarkdown(root, rootSkip)
  // Pages at the top level win, unless wiki/ holds real pages of its own.
  const wikiDir = wikiHasPages || (!rootHasPages && isDir(wikiAbs)) ? 'wiki' : ''
  const wikiAbsDir = wikiDir ? wikiAbs : root
  const indexName = findName(wikiAbsDir, 'index.md') ?? 'index.md'
  const logName = findName(wikiAbsDir, 'log.md') ?? 'log.md'
  const indexFile = join2(wikiDir, indexName)
  let managedIndex = true
  let indexText = ''
  try {
    indexText = readFileSync(join(root, indexFile), 'utf8')
    managedIndex = indexText.includes(MANAGED_INDEX_MARKER)
  } catch {
    /* no index yet: the app may create one */
  }
  const schemaFiles: string[] = []
  for (const dir of wikiDir ? ['', wikiDir] : ['']) {
    for (const cand of SCHEMA_CANDIDATES) {
      const real = findName(dir ? join(root, dir) : root, cand)
      if (real) schemaFiles.push(join2(dir, real))
    }
  }
  let schemaText = ''
  for (const f of schemaFiles) {
    try {
      schemaText += readFileSync(join(root, f), 'utf8')
    } catch {
      /* unreadable */
    }
  }
  // Old app-made wikis (wiki/ folder) used markdown links; everything else defaults to wikilinks.
  const wikilinks = indexText.includes('[[') || schemaText.includes('[[') || (!indexText && wikiDir === '')
  return { wikiDir, rawDir, indexFile, logFile: join2(wikiDir, logName), schemaFiles, managedIndex, wikilinks }
}

export type FolderKind = 'empty' | 'wiki' | 'other'

/** 'empty' (only hidden files), 'wiki' (has markdown pages or a wiki structure), or 'other' (non-empty, no pages). */
export function inspectFolder(root: string): FolderKind {
  const visible = entries(root).filter((e) => !e.startsWith('.'))
  if (!visible.length) return 'empty'
  if (isDir(join(root, 'wiki')) || findName(root, 'index.md') || SCHEMA_CANDIDATES.some((c) => findName(root, c))) return 'wiki'
  return hasMarkdown(root, new Set()) ? 'wiki' : 'other'
}

/** Sets up a brand-new wiki in the top-level layout. Only call for an empty folder, or after the user agreed. Never overwrites. */
export function createNewWiki(root: string): void {
  for (const d of DEFAULT_FOLDERS) mkdirSync(join(root, d), { recursive: true })
  const schema = join(root, DEFAULT_SCHEMA_FILE)
  if (!existsSync(schema)) writeFileSync(schema, DEFAULT_SCHEMA)
  if (!existsSync(join(root, 'log.md')))
    writeFileSync(
      join(root, 'log.md'),
      '# Wiki Log\n\n> Chronological record of all wiki actions. Append-only.\n> Format: `## [YYYY-MM-DD] action | subject`\n'
    )
  if (!existsSync(join(root, 'index.md'))) rebuildIndex(root)
}

export function readSchema(root: string): string {
  const layout = detectLayout(root)
  const parts = layout.schemaFiles.map((f) => {
    try {
      return `<!-- ${f} -->\n${readFileSync(join(root, f), 'utf8')}`
    } catch {
      return ''
    }
  })
  const text = parts.filter(Boolean).join('\n\n')
  return text || DEFAULT_SCHEMA
}

/** A short description of where things are, given to the model so it follows this wiki's structure. */
export function describeLayout(root: string): string {
  const l = detectLayout(root)
  const where = l.wikiDir ? `inside ${l.wikiDir}/` : 'at the top level of the knowledge base'
  const folders = entries(l.wikiDir ? join(root, l.wikiDir) : root)
    .filter((e) => !e.startsWith('.') && !IGNORED_DIRS.has(e) && e !== l.rawDir && e !== 'wiki' && isDir(join(root, l.wikiDir, e)))
    .map((e) => `${join2(l.wikiDir, e)}/`)
  return [
    `Wiki pages live ${where}.`,
    folders.length ? `Existing page folders: ${folders.join(', ')}. Put new pages in the folder that fits, following the schema.` : '',
    `Original sources live in ${l.rawDir}/ and must never be written.`,
    `The index is ${l.indexFile} and the log is ${l.logFile}; the app updates both, so do not output them.`
  ]
    .filter(Boolean)
    .join('\n')
}

export function listTree(root: string, rel = ''): FileNode[] {
  const abs = rel ? safeResolve(root, rel) : root
  let entries: string[]
  try {
    entries = readdirSync(abs)
  } catch {
    return []
  }
  const nodes: FileNode[] = []
  for (const name of entries) {
    if (name.startsWith('.') || IGNORED_DIRS.has(name)) continue
    const childRel = rel ? `${rel}/${name}` : name
    let isDir = false
    try {
      isDir = statSync(join(abs, name)).isDirectory()
    } catch {
      continue
    }
    nodes.push({ name, path: childRel, isDir, children: isDir ? listTree(root, childRel) : undefined })
  }
  return nodes.sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1))
}

/** The top-level tree, with each entry tagged by its role in this wiki's detected layout. */
export function listWikiTree(root: string): FileNode[] {
  const layout = detectLayout(root)
  const schemas = new Set(layout.schemaFiles)
  return listTree(root).map((n) => {
    if (!n.isDir) return schemas.has(n.path) ? { ...n, role: 'schema' as const } : n
    if (n.name === layout.rawDir) return { ...n, role: 'raw' as const }
    if (layout.wikiDir ? n.name === layout.wikiDir : true) return { ...n, role: 'pages' as const }
    return n
  })
}

export interface FrontMatter {
  title?: string
  summary?: string
  sources: string[]
  updated?: string
}

/** Reads the small YAML subset our pages use: scalar keys plus the "sources" list. */
export function parseFrontMatter(md: string): { meta: FrontMatter; body: string } {
  const meta: FrontMatter = { sources: [] }
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(md)
  if (!m) return { meta, body: md }
  let listKey: string | null = null
  for (const line of m[1].split(/\r?\n/)) {
    const item = /^\s+-\s+(.*)$/.exec(line)
    if (item && listKey === 'sources') {
      meta.sources.push(unquote(item[1]))
      continue
    }
    const kv = /^([A-Za-z_]+):\s*(.*)$/.exec(line)
    if (!kv) continue
    const [, key, value] = kv
    listKey = value ? null : key
    if (key === 'title') meta.title = unquote(value)
    else if (key === 'summary') meta.summary = unquote(value)
    else if (key === 'updated') meta.updated = unquote(value)
    else if (key === 'sources' && value.startsWith('['))
      meta.sources = value.replace(/^\[|\]$/g, '').split(',').map(unquote).filter(Boolean)
  }
  return { meta, body: md.slice(m[0].length) }
}

const unquote = (s: string): string => s.trim().replace(/^["']|["']$/g, '')

export interface WikiPage {
  path: string
  title: string
  summary: string
  sources: string[]
  content: string
}

function walkMarkdown(root: string, rel: string, skip: Set<string>, out: string[]): void {
  for (const n of listTree(root, rel)) {
    if (skip.has(n.path)) continue
    if (n.isDir) walkMarkdown(root, n.path, skip, out)
    else if (n.name.toLowerCase().endsWith('.md')) out.push(n.path)
  }
}

/** Every page of the wiki, whatever its layout. Sources, index, log and conventions files are not pages. */
export function listPages(root: string): WikiPage[] {
  const l = detectLayout(root)
  const skip = new Set([l.rawDir, l.indexFile, l.logFile, ...l.schemaFiles])
  // A root-level wiki should not pick up a leftover, empty wiki/ folder either.
  if (!l.wikiDir) skip.add('wiki')
  const paths: string[] = []
  walkMarkdown(root, l.wikiDir, skip, paths)
  return paths.map((p) => {
    const content = readFileSync(join(root, p), 'utf8')
    const { meta, body } = parseFrontMatter(content)
    const heading = /^#\s+(.+)$/m.exec(body)?.[1]
    const name = p.split('/').pop()!.replace(/\.md$/i, '')
    return {
      path: p,
      title: meta.title ?? heading ?? name.replace(/[-_]/g, ' '),
      summary: meta.summary ?? '',
      sources: meta.sources,
      content
    }
  })
}

/** Link from the index's folder to a page, in the wiki's own link style. */
function indexLink(l: Layout, pagePath: string, title: string): string {
  const base = dirname(l.indexFile) === '.' ? '' : dirname(l.indexFile)
  const rel = base && pagePath.startsWith(`${base}/`) ? pagePath.slice(base.length + 1) : pagePath
  return l.wikilinks ? `[[${rel.replace(/\.md$/i, '')}]]` : `[${title}](${rel})`
}

const pageLine = (l: Layout, p: { path: string; title: string; summary: string }): string =>
  `- ${indexLink(l, p.path, p.title)}${l.wikilinks ? ` — ${p.title}${p.summary ? `: ${p.summary}` : ''}` : p.summary ? ` — ${p.summary}` : ''}`

/** Rewrites an index the app owns, grouped by folder. Never touches a hand-made one; use updateIndex for that. */
export function rebuildIndex(root: string): void {
  const l = detectLayout(root)
  if (!l.managedIndex) return
  const pages = listPages(root).sort((a, b) => a.path.localeCompare(b.path))
  const lines = [
    '# Index',
    '',
    `> Every wiki page with a one-line summary. ${pages.length} page${pages.length === 1 ? '' : 's'}.`,
    `> ${MANAGED_INDEX_MARKER}; to organise it by hand, delete this line and the app will only add new pages at the end.`,
    ''
  ]
  const groups = new Map<string, typeof pages>()
  for (const p of pages) {
    const rel = l.wikiDir ? p.path.slice(l.wikiDir.length + 1) : p.path
    const folder = rel.includes('/') ? rel.split('/')[0] : ''
    groups.set(folder, [...(groups.get(folder) ?? []), p])
  }
  for (const [folder, list] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
    if (folder) lines.push(`## ${folder.charAt(0).toUpperCase()}${folder.slice(1).replace(/[-_]/g, ' ')}`, '')
    for (const p of list.sort((a, b) => a.title.localeCompare(b.title))) lines.push(pageLine(l, p))
    lines.push('')
  }
  writeFileSync(join(root, l.indexFile), lines.join('\n'))
}

export interface IndexEntry {
  /** Heading the line belongs under, e.g. "### Testing". Empty = no preference. */
  heading: string
  line: string
}

/** The page a line of an index points at, normalised to a root-relative path without .md. */
function linkTarget(line: string, l: Layout): string | null {
  const m = /\[\[([^\]|#]+)/.exec(line) ?? /\]\(([^)#\s]+)/.exec(line)
  if (!m || /^[a-z]+:/i.test(m[1])) return null
  const base = dirname(l.indexFile) === '.' ? '' : dirname(l.indexFile)
  const t = m[1].trim().replace(/^\.?\//, '').replace(/\.md$/i, '')
  return (base && !t.startsWith(`${base}/`) ? `${base}/${t}` : t).toLowerCase()
}

const headingText = (h: string): string => h.replace(/^#+\s*/, '').trim().toLowerCase()

/**
 * Puts the model's index lines into a user-owned index: a line for a page that is already listed
 * replaces that line; a new one goes at the end of the list under its heading, or under a new
 * heading at the end of the file. Only lines for pages that were just written are accepted, and
 * nothing else in the index changes.
 */
export function applyIndexEntries(root: string, entries: IndexEntry[], writtenPages: string[]): void {
  const l = detectLayout(root)
  if (l.managedIndex || !entries.length) return
  const abs = join(root, l.indexFile)
  if (!existsSync(abs)) return
  const allowed = new Set(writtenPages.map((p) => p.replace(/\.md$/i, '').toLowerCase()))
  const lines = readFileSync(abs, 'utf8').split('\n')
  const done = new Set<string>()
  for (const e of entries) {
    const target = linkTarget(e.line, l)
    if (!target || !allowed.has(target) || done.has(target)) continue
    done.add(target)
    const existing = lines.findIndex((x) => /^\s*[-*]\s/.test(x) && linkTarget(x, l) === target)
    if (existing !== -1) {
      lines[existing] = e.line
      continue
    }
    const h = e.heading ? lines.findIndex((x) => /^#{1,6}\s/.test(x) && headingText(x) === headingText(e.heading)) : -1
    if (h === -1) {
      while (lines.length && lines[lines.length - 1] === '') lines.pop()
      if (e.heading) lines.push('', e.heading, '')
      lines.push(e.line, '')
      continue
    }
    // End of this section's content: just before the next heading, skipping trailing blank lines.
    let end = lines.findIndex((x, i) => i > h && /^#{1,6}\s/.test(x))
    if (end === -1) end = lines.length
    while (end > h + 1 && lines[end - 1].trim() === '') end--
    lines.splice(end, 0, e.line)
  }
  writeFileSync(abs, lines.join('\n'))
}

export const ADDED_HEADING = '## Added by AI Knowledge Base'

/**
 * After new pages are written: rebuild an app-owned index, or add any page the user's own
 * index doesn't mention yet to the end of it, leaving everything already there untouched.
 */
export function updateIndex(root: string, newPages: string[]): void {
  const l = detectLayout(root)
  if (l.managedIndex) return rebuildIndex(root)
  const abs = join(root, l.indexFile)
  const text = readFileSync(abs, 'utf8')
  const lower = text.toLowerCase()
  const pages = new Map(listPages(root).map((p) => [p.path, p]))
  const missing = newPages.filter((path) => {
    const rel = path.toLowerCase()
    const stem = rel.split('/').pop()!.replace(/\.md$/i, '')
    const mentions = [`(${rel})`, `/${rel})`, `[[${stem}]]`, `[[${stem}|`, `/${stem}]]`, `/${stem}|`, `/${stem}.md)`, `(${stem}.md)`]
    return !mentions.some((m) => lower.includes(m))
  })
  if (!missing.length) return
  const lines = missing.map((path) => {
    const p = pages.get(path)
    return pageLine(l, { path, title: p?.title ?? path, summary: p?.summary ?? '' })
  })
  const sepText = text.includes(ADDED_HEADING) ? (text.endsWith('\n') ? '' : '\n') : `${text.endsWith('\n') ? '' : '\n'}\n${ADDED_HEADING}\n\n`
  appendFileSync(abs, sepText + lines.join('\n') + '\n')
}

/** Appends to log.md in the common llm-wiki format: "## [YYYY-MM-DD] action | subject" then bullets. */
export function appendLog(root: string, action: string, subject: string, details: string[] = []): void {
  const l = detectLayout(root)
  const abs = join(root, l.logFile)
  const day = new Date().toISOString().slice(0, 10)
  let prefix = '\n'
  if (!existsSync(abs)) {
    mkdirSync(dirname(abs), { recursive: true })
    writeFileSync(abs, '# Wiki Log\n')
  } else if (readFileSync(abs, 'utf8').endsWith('\n\n')) prefix = ''
  const body = details.filter(Boolean).map((d) => `- ${d.trim()}`)
  appendFileSync(abs, `${prefix}## [${day}] ${action} | ${subject}\n${body.length ? body.join('\n') + '\n' : ''}`)
}

/** Writes a page the model produced. Refuses sources, the index, the log and conventions files. */
export function writePage(root: string, rel: string, content: string): void {
  const l = detectLayout(root)
  const lower = rel.toLowerCase()
  if (lower.startsWith(`${l.rawDir.toLowerCase()}/`)) throw new Error(`Refused to write into ${l.rawDir}/: ${rel}`)
  if ([l.indexFile, l.logFile, ...l.schemaFiles].some((f) => f.toLowerCase() === lower)) throw new Error(`Refused to overwrite ${rel}`)
  const abs = safeResolve(root, rel)
  mkdirSync(dirname(abs), { recursive: true })
  writeFileSync(abs, content.endsWith('\n') ? content : content + '\n')
}

const STOP = new Set(
  'a an and are as at be but by can do does for from how i in is it me my of on or our so that the this to was we what when where which who why will with you your'.split(' ')
)

export function tokenize(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9][a-z0-9_-]*/g) ?? []).filter((t) => t.length > 1 && !STOP.has(t))
}

/**
 * Picks wiki pages to put in the model's context. Simple term scoring, weighted toward titles.
 * Good enough for hundreds of pages; a vector index is the planned next step for larger bases.
 */
export function searchPages(pages: WikiPage[], query: string, limit = 6): WikiPage[] {
  const terms = [...new Set(tokenize(query))]
  if (!terms.length) return []
  const scored = pages.map((p) => {
    const title = p.title.toLowerCase()
    const path = p.path.toLowerCase()
    const body = p.content.toLowerCase()
    let score = 0
    for (const t of terms) {
      if (title.includes(t)) score += 5
      else if (path.includes(t)) score += 2
      if (p.summary.toLowerCase().includes(t)) score += 2
      let i = 0
      let hits = 0
      while ((i = body.indexOf(t, i)) !== -1 && hits < 20) {
        hits++
        i += t.length
      }
      score += Math.log1p(hits)
    }
    return { p, score }
  })
  return scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((s) => s.p)
}

/** Builds the <wiki> context block within a character budget. */
export function buildWikiContext(root: string, query: string, budgetChars = 48_000): { context: string; sources: SourceRef[] } {
  const l = detectLayout(root)
  const pages = listPages(root)
  const picked = searchPages(pages, query)
  let index = ''
  try {
    index = readFileSync(join(root, l.indexFile), 'utf8')
  } catch {
    /* none yet */
  }
  const parts: string[] = []
  let used = 0
  if (index) {
    // The index is the map of the whole wiki; a long one is cut rather than dropped.
    const cap = Math.floor(budgetChars / 4)
    const text = index.length > cap ? index.slice(0, cap) + '\n[...index truncated]' : index
    parts.push(`<page path="${l.indexFile}">\n${text}\n</page>`)
    used += text.length
  }
  const sources: SourceRef[] = []
  for (const p of picked) {
    const room = budgetChars - used
    if (room < 500) break
    const text = p.content.length > room ? p.content.slice(0, room) + '\n[...truncated]' : p.content
    parts.push(`<page path="${p.path}">\n${text}\n</page>`)
    used += text.length
    sources.push({ path: p.path, title: p.title })
  }
  return { context: parts.join('\n\n'), sources }
}
