import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync, appendFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import type { FileNode, SourceRef } from '@shared/types'
import { DEFAULT_FOLDERS, DEFAULT_SCHEMA, LEGACY_DEFAULT_SCHEMAS } from '@shared/prompts'
import { localDate } from '@shared/dates'

/** Created only when starting a brand-new wiki in an empty folder. */
export const DEFAULT_SCHEMA_FILE = 'SCHEMA.md'
/** Conventions files, read in this order when a wiki has more than one. */
export const SCHEMA_CANDIDATES = ['SCHEMA.md', 'CLAUDE.md', 'AGENTS.md']
const RAW_CANDIDATES = ['raw', 'sources', 'raw-sources', '_raw']
/** Marks an index.md the app wrote itself. Any other index.md is the user's and is never rebuilt. */
export const MANAGED_INDEX_MARKER = 'This file is rebuilt by the app'
const IGNORED_DIRS = new Set(['node_modules', '.git', '.obsidian', '.trash'])
/**
 * Folders never read as wiki pages, at any depth: generated output and archives. Their copies of
 * real pages would otherwise crowd the originals out of search. They still show in the file tree.
 */
export const DEFAULT_SKIP_DIRS = ['build', 'dist', 'out', '_archive']
/** Optional file in a wiki's root listing more folders or files to leave out of search, one per line. */
export const IGNORE_FILE = '.akbignore'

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
  /**
   * Copies of the old default AGENTS.md that the first version wrote into wikis that already had
   * their own conventions. They are not sent to the model, not pages, and not writable by it.
   */
  strayDefaults: string[]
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

/** Any markdown below this folder (skipping raw sources, hidden folders and generated output)? */
function hasMarkdown(abs: string, skip: Set<string>, depth = 0): boolean {
  if (depth > 6) return false
  for (const name of entries(abs)) {
    if (name.startsWith('.') || IGNORED_DIRS.has(name) || DEFAULT_SKIP_DIRS.includes(name) || (depth === 0 && skip.has(name))) continue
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
  const found: Array<{ path: string; text: string }> = []
  for (const dir of wikiDir ? ['', wikiDir] : ['']) {
    for (const cand of SCHEMA_CANDIDATES) {
      const real = findName(dir ? join(root, dir) : root, cand)
      if (!real) continue
      let text = ''
      try {
        text = readFileSync(join(root, dir, real), 'utf8')
      } catch {
        /* unreadable */
      }
      found.push({ path: join2(dir, real), text })
    }
  }
  // An untouched copy of the old default only counts when it is the wiki's only conventions file.
  const isStray = (t: string): boolean => LEGACY_DEFAULT_SCHEMAS.some((d) => normalizeText(d) === normalizeText(t))
  const own = found.filter((f) => !isStray(f.text))
  const kept = own.length ? own : found
  const schemaFiles = kept.map((f) => f.path)
  const strayDefaults = found.filter((f) => !kept.includes(f)).map((f) => f.path)
  const schemaText = kept.map((f) => f.text).join('')
  // Old app-made wikis (wiki/ folder) used markdown links; everything else defaults to wikilinks.
  const wikilinks = indexText.includes('[[') || schemaText.includes('[[') || (!indexText && wikiDir === '')
  return { wikiDir, rawDir, indexFile, logFile: join2(wikiDir, logName), schemaFiles, strayDefaults, managedIndex, wikilinks }
}

const normalizeText = (t: string): string => t.replace(/\r\n/g, '\n').trim()

export type FolderKind = 'empty' | 'wiki' | 'notes' | 'other'

/**
 * 'empty': only hidden files. 'wiki': has a conventions file, an index.md or a wiki/ folder.
 * 'notes': markdown files but none of those (a code repo with a README, a plain notes folder).
 * 'other': files, but no markdown. Only 'empty' may be set up without asking the user.
 */
export function inspectFolder(root: string): FolderKind {
  const visible = entries(root).filter((e) => !e.startsWith('.'))
  if (!visible.length) return 'empty'
  if (isDir(join(root, 'wiki')) || findName(root, 'index.md') || SCHEMA_CANDIDATES.some((c) => findName(root, c))) return 'wiki'
  return hasMarkdown(root, new Set()) ? 'notes' : 'other'
}

/** Adds only the conventions file, index and log, for a folder of notes the user agreed to turn into a wiki. */
export function adoptNotesFolder(root: string): void {
  const schema = join(root, DEFAULT_SCHEMA_FILE)
  if (!existsSync(schema)) writeFileSync(schema, DEFAULT_SCHEMA)
  if (!existsSync(join(root, 'log.md')))
    writeFileSync(
      join(root, 'log.md'),
      '# Wiki Log\n\n> Chronological record of all wiki actions. Append-only.\n> Format: `## [YYYY-MM-DD] action | subject`\n'
    )
  if (!existsSync(join(root, 'index.md'))) rebuildIndex(root)
}

interface SkipRules {
  names: Set<string>
  paths: string[]
}

/** Default skip folders plus the wiki's own .akbignore: a bare name matches at any depth, a path with "/" matches from the root. */
export function skipRules(root: string): SkipRules {
  const rules: SkipRules = { names: new Set(DEFAULT_SKIP_DIRS), paths: [] }
  let text = ''
  try {
    text = readFileSync(join(root, IGNORE_FILE), 'utf8')
  } catch {
    return rules
  }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim().replace(/^\.?\//, '').replace(/\/+$/, '')
    if (!line) continue
    if (line.startsWith('!')) rules.names.delete(line.slice(1))
    else if (line.includes('/')) rules.paths.push(line.toLowerCase())
    else rules.names.add(line)
  }
  return rules
}

const skipped = (rel: string, name: string, rules: SkipRules): boolean =>
  rules.names.has(name) || rules.paths.some((p) => rel.toLowerCase() === p || rel.toLowerCase().startsWith(`${p}/`))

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

function walkMarkdown(root: string, rel: string, skip: Set<string>, rules: SkipRules, out: string[]): void {
  for (const n of listTree(root, rel)) {
    if (skip.has(n.path) || skipped(n.path, n.name, rules)) continue
    if (n.isDir) walkMarkdown(root, n.path, skip, rules, out)
    else if (n.name.toLowerCase().endsWith('.md')) out.push(n.path)
  }
}

/**
 * Every page of the wiki, whatever its layout. Sources, index, log, conventions files, generated
 * output (build/, dist/ ...) and anything listed in .akbignore are not pages.
 */
export function listPages(root: string): WikiPage[] {
  const l = detectLayout(root)
  const skip = new Set([l.rawDir, l.indexFile, l.logFile, ...l.schemaFiles, ...l.strayDefaults])
  // A root-level wiki should not pick up a leftover, empty wiki/ folder either.
  if (!l.wikiDir) skip.add('wiki')
  const paths: string[] = []
  walkMarkdown(root, l.wikiDir, skip, skipRules(root), paths)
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
  const day = localDate()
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
  if ([l.indexFile, l.logFile, ...l.schemaFiles, ...l.strayDefaults].some((f) => f.toLowerCase() === lower)) throw new Error(`Refused to overwrite ${rel}`)
  const abs = safeResolve(root, rel)
  mkdirSync(dirname(abs), { recursive: true })
  writeFileSync(abs, content.endsWith('\n') ? content : content + '\n')
}

const STOP = new Set(
  'a an and are as at be but by can do does for from how i in is it me my of on or our so that the this to was we what when where which who whom whose why will with you your'.split(' ')
)

export function tokenize(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9][a-z0-9_-]*/g) ?? []).filter((t) => t.length > 1 && !STOP.has(t))
}

/**
 * Picks whole pages, for ingest (which needs complete pages to update). Simple term scoring,
 * weighted toward titles. Chat uses searchSections instead, so long pages don't crowd out others.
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
      score += Math.log1p(countHits(body, t))
    }
    return { p, score }
  })
  return scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((s) => s.p)
}

function countHits(text: string, term: string, max = 20): number {
  let i = 0
  let hits = 0
  while ((i = text.indexOf(term, i)) !== -1 && hits < max) {
    hits++
    i += term.length
  }
  return hits
}

/** One heading's worth of a page: the unit chat retrieval scores and sends. */
export interface Section {
  page: WikiPage
  /** Heading trail, e.g. "EM32: Metal Processes > Leadership". Empty for text before the first heading. */
  heading: string
  /** Heading slug for links, e.g. "em32-metal-processes". */
  anchor: string
  text: string
  /** Position in the page, to keep a page's sections in order. */
  order: number
}

/** Longest section sent as-is; longer ones are split at paragraph breaks, and tables keep their header row. */
const SECTION_CHARS = 6_000

const slug = (h: string): string =>
  h
    .toLowerCase()
    .replace(/\{#[^}]*\}/g, '')
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')

/** Splits a long section into pieces under SECTION_CHARS, repeating a table's header row in each piece. */
function splitLong(text: string): string[] {
  if (text.length <= SECTION_CHARS) return [text]
  const lines = text.split('\n')
  const isRow = (l: string | undefined): boolean => !!l && l.trimStart().startsWith('|')
  const isRule = (l: string | undefined): boolean => !!l && /^\s*\|[\s:|-]+\|\s*$/.test(l)
  const out: string[] = []
  let cur: string[] = []
  let size = 0
  let header: string[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (isRow(line) && isRule(lines[i + 1]) && !isRow(lines[i - 1])) header = [line, lines[i + 1]]
    else if (!isRow(line) && line.trim()) header = []
    if (size + line.length > SECTION_CHARS && cur.length) {
      out.push(cur.join('\n'))
      cur = isRow(line) && header.length && !header.includes(line) ? [...header] : []
      size = cur.reduce((n, l) => n + l.length + 1, 0)
    }
    cur.push(line)
    size += line.length + 1
  }
  if (cur.length) out.push(cur.join('\n'))
  return out
}

/** Breaks a page into sections at headings (front matter is dropped, title and summary are kept separately). */
export function pageSections(page: WikiPage): Section[] {
  const { body } = parseFrontMatter(page.content)
  const lines = body.split('\n')
  const trail: string[] = []
  const sections: Section[] = []
  let buf: string[] = []
  let heading = ''
  let inFence = false
  const flush = (): void => {
    const text = buf.join('\n').trim()
    buf = []
    if (!text) return
    for (const piece of splitLong(text)) sections.push({ page, heading, anchor: slug(trail[trail.length - 1] ?? ''), text: piece, order: sections.length })
  }
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence
    const h = !inFence && /^(#{1,4})\s+(.+?)\s*#*\s*$/.exec(line)
    if (h) {
      flush()
      const level = h[1].length
      trail.length = Math.max(0, level - 1)
      trail[level - 1] = h[2].replace(/\s*\{#[^}]*\}\s*$/, '')
      heading = trail.filter(Boolean).join(' > ')
    }
    buf.push(line)
  }
  flush()
  return sections
}

/**
 * Scores every section of every page. Terms in the section's heading and the page's title count
 * most; a page whose name matches the question lifts all its sections a little.
 */
export function searchSections(pages: WikiPage[], query: string, limit = 40): Array<{ section: Section; score: number }> {
  const terms = [...new Set(tokenize(query))]
  if (!terms.length) return []
  // Rare terms matter more than common ones ("wunch" beats "phone").
  const docs = pages.map((p) => p.content.toLowerCase())
  const weight = new Map(terms.map((t) => [t, Math.log(1 + pages.length / (1 + docs.filter((d: string) => d.includes(t)).length))]))
  const out: Array<{ section: Section; score: number }> = []
  for (const p of pages) {
    const title = `${p.title} ${p.path}`.toLowerCase()
    const pageBoost = terms.reduce((s, t) => s + (title.includes(t) ? weight.get(t)! : 0), 0)
    for (const s of pageSections(p)) {
      const head = s.heading.toLowerCase()
      const body = s.text.toLowerCase()
      let score = 0
      let matched = 0
      for (const t of terms) {
        const w = weight.get(t)!
        const hits = countHits(body, t)
        if (hits || head.includes(t)) matched++
        score += w * (Math.log1p(hits) + (head.includes(t) ? 1.5 : 0))
      }
      if (!matched) continue
      // Sections that match more of the question's terms beat ones that repeat a single term.
      score *= matched / terms.length
      score += pageBoost * 0.5
      out.push({ section: s, score })
    }
  }
  return out.sort((a, b) => b.score - a.score).slice(0, limit)
}

/**
 * Builds the <wiki> context block within a character budget. Sends the best-matching sections of
 * pages, not whole pages, so one long page can't use up the budget; the index goes last and is cut
 * to whatever room is left.
 */
export function buildWikiContext(
  root: string,
  query: string,
  budgetChars = 48_000
): { context: string; sources: SourceRef[]; pagesSearched: number } {
  const l = detectLayout(root)
  const pages = listPages(root)
  const ranked = searchSections(pages, query)
  // Keep the index's share small but present: it is the map of the whole wiki.
  const indexCap = Math.min(Math.floor(budgetChars / 6), 8_000)
  let room = budgetChars - indexCap
  const picked: Section[] = []
  const perPage = new Map<string, number>()
  for (const { section } of ranked) {
    // Section text plus its tags, the page tag and the page's summary/sources line.
    const cost = section.text.length + section.heading.length + 60 + (perPage.has(section.page.path) ? 0 : section.page.path.length + section.page.title.length + section.page.summary.length + section.page.sources.join(', ').length + 60)
    if (cost > room) continue
    // At most four sections from one page, so several pages get a say.
    const n = perPage.get(section.page.path) ?? 0
    if (n >= 4) continue
    perPage.set(section.page.path, n + 1)
    picked.push(section)
    room -= cost
    if (room < 400) break
  }
  // Group by page in rank order of each page's best section, and keep each page's sections in reading order.
  const order: string[] = []
  for (const s of picked) if (!order.includes(s.page.path)) order.push(s.page.path)
  const parts: string[] = []
  const sources: SourceRef[] = []
  for (const path of order) {
    const secs = picked.filter((s) => s.page.path === path).sort((a, b) => a.order - b.order)
    const page = secs[0].page
    const meta = [page.summary && `summary: ${page.summary}`, page.sources.length && `sources: ${page.sources.join(', ')}`].filter(Boolean).join('\n')
    const body = secs.map((s) => (s.heading ? `<section heading="${s.heading.replace(/"/g, "'")}">\n${s.text}\n</section>` : s.text)).join('\n\n')
    parts.push(`<page path="${page.path}" title="${page.title.replace(/"/g, "'")}">\n${meta ? `${meta}\n\n` : ''}${body}\n</page>`)
    sources.push({ path: page.path, title: page.title })
  }
  let index = ''
  try {
    index = readFileSync(join(root, l.indexFile), 'utf8')
  } catch {
    /* none yet */
  }
  if (index) {
    // Whatever the pages left over, measured on what was actually built (tags and metadata included).
    const used = parts.reduce((n, p) => n + p.length + 2, 0)
    const cap = Math.max(1_000, budgetChars - used - 100)
    const text = index.length > cap ? index.slice(0, cap) + '\n[...index truncated]' : index
    parts.push(`<page path="${l.indexFile}">\n${text}\n</page>`)
  }
  return { context: parts.join('\n\n'), sources, pagesSearched: pages.length }
}
