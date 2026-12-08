import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync, appendFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import type { FileNode, SourceRef } from '@shared/types'
import { DEFAULT_SCHEMA } from '@shared/prompts'

export const SCHEMA_FILE = 'AGENTS.md'
export const RAW_DIR = 'raw'
export const WIKI_DIR = 'wiki'
export const INDEX_FILE = 'wiki/index.md'
export const LOG_FILE = 'wiki/log.md'

export const toPosix = (p: string): string => p.split(sep).join('/')

/** Resolve a knowledge-base-relative path, refusing anything that escapes the root. */
export function safeResolve(root: string, rel: string): string {
  const abs = resolve(root, rel)
  const r = relative(resolve(root), abs)
  if (r.startsWith('..') || resolve(r) === r) throw new Error(`Path is outside the knowledge base: ${rel}`)
  return abs
}

export function ensureKnowledgeBase(root: string): void {
  for (const d of [RAW_DIR, WIKI_DIR]) mkdirSync(join(root, d), { recursive: true })
  const schema = join(root, SCHEMA_FILE)
  if (!existsSync(schema)) writeFileSync(schema, DEFAULT_SCHEMA)
  if (!existsSync(join(root, LOG_FILE))) writeFileSync(join(root, LOG_FILE), '# Log\n\nA record of what was added to this knowledge base.\n')
  if (!existsSync(join(root, INDEX_FILE))) rebuildIndex(root)
}

export function readSchema(root: string): string {
  try {
    return readFileSync(join(root, SCHEMA_FILE), 'utf8')
  } catch {
    return DEFAULT_SCHEMA
  }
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
    if (name.startsWith('.') || name === 'node_modules') continue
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

function walkMarkdown(root: string, rel: string, out: string[]): void {
  for (const n of listTree(root, rel)) {
    if (n.isDir) walkMarkdown(root, n.path, out)
    else if (n.name.endsWith('.md')) out.push(n.path)
  }
}

export function listPages(root: string): WikiPage[] {
  const paths: string[] = []
  walkMarkdown(root, WIKI_DIR, paths)
  return paths
    .filter((p) => p !== INDEX_FILE && p !== LOG_FILE)
    .map((p) => {
      const content = readFileSync(join(root, p), 'utf8')
      const { meta, body } = parseFrontMatter(content)
      const heading = /^#\s+(.+)$/m.exec(body)?.[1]
      const name = p.split('/').pop()!.replace(/\.md$/, '')
      return {
        path: p,
        title: meta.title ?? heading ?? name.replace(/-/g, ' '),
        summary: meta.summary ?? '',
        sources: meta.sources,
        content
      }
    })
}

export function rebuildIndex(root: string): void {
  const pages = listPages(root).sort((a, b) => a.title.localeCompare(b.title))
  const lines = [
    '# Index',
    '',
    `${pages.length} page${pages.length === 1 ? '' : 's'}. This file is rebuilt by the app; edits here will be replaced.`,
    ''
  ]
  for (const p of pages) {
    const link = p.path.slice(WIKI_DIR.length + 1)
    lines.push(`- [${p.title}](${link})${p.summary ? ` — ${p.summary}` : ''}`)
  }
  writeFileSync(join(root, INDEX_FILE), lines.join('\n') + '\n')
}

export function appendLog(root: string, entry: string): void {
  const stamp = new Date().toISOString().replace('T', ' ').slice(0, 16)
  appendFileSync(join(root, LOG_FILE), `\n## ${stamp}\n${entry.trim()}\n`)
}

export function writePage(root: string, rel: string, content: string): void {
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
    const body = p.content.toLowerCase()
    let score = 0
    for (const t of terms) {
      if (title.includes(t)) score += 5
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
  const pages = listPages(root)
  const picked = searchPages(pages, query)
  let index = ''
  try {
    index = readFileSync(join(root, INDEX_FILE), 'utf8')
  } catch {
    /* none yet */
  }
  const parts: string[] = []
  let used = 0
  if (index && index.length < budgetChars / 4) {
    parts.push(`<page path="${INDEX_FILE}">\n${index}\n</page>`)
    used += index.length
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
