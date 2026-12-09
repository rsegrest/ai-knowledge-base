import { copyFile, mkdir, readdir, stat } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import { basename, extname, join, relative } from 'node:path'
import type { IngestEvent } from '@shared/types'
import { INGEST_SYSTEM_PROMPT } from '@shared/prompts'
import { localDate } from '@shared/dates'
import { complete, type Connection, type Usage } from '../providers'
import { extractText, isSupported } from './extract'
import {
  type IndexEntry, appendLog, applyIndexEntries, describeLayout, detectLayout, listPages, readSchema, safeResolve, searchPages, toPosix, updateIndex,
  writePage, type Layout
} from './store'

/** Longest slice of a source sent in one request. Larger files are split into parts. */
const CHUNK_CHARS = 60_000

interface Planned {
  abs: string
  /** Where the copy lives inside raw/, relative to the knowledge base root. */
  rawRel: string
}

/** Expands dropped folders into files, keeping each folder's name as a subfolder of raw/. */
async function plan(root: string, rawDir: string, paths: string[]): Promise<Planned[]> {
  const out: Planned[] = []
  const rawRoot = join(root, rawDir)
  const visit = async (abs: string, relBase: string): Promise<void> => {
    const s = await stat(abs)
    const name = basename(abs)
    if (name.startsWith('.')) return
    if (s.isDirectory()) {
      for (const child of await readdir(abs)) await visit(join(abs, child), `${relBase}${name}/`)
    } else {
      out.push({ abs, rawRel: `${rawDir}/${relBase}${name}` })
    }
  }
  for (const p of paths) {
    // Files already inside raw/ are re-ingested in place, not copied again.
    const inRaw = relative(rawRoot, p)
    if (!inRaw.startsWith('..') && !inRaw.startsWith('/') && (await stat(p)).isFile()) {
      out.push({ abs: p, rawRel: `${rawDir}/${toPosix(inRaw)}` })
      continue
    }
    await visit(p, '')
  }
  return out
}

function uniqueRawPath(root: string, rel: string, src: string): string {
  let candidate = rel
  let n = 2
  while (existsSync(join(root, candidate))) {
    const abs = join(root, candidate)
    if (abs === src) return candidate
    const ext = extname(rel)
    candidate = `${rel.slice(0, rel.length - ext.length)} (${n++})${ext}`
  }
  return candidate
}

/** The real index.md text (so the model sees its headings and style), or a page list when there is none. */
function indexForPrompt(root: string, layout: Layout, pages: Array<{ path: string; title: string; summary: string }>): string {
  try {
    const text = readFileSync(join(root, layout.indexFile), 'utf8')
    return text.length > 40_000 ? `${text.slice(0, 40_000)}\n[...index truncated]` : text
  } catch {
    return pages.map((p) => `- ${p.path}: ${p.title}${p.summary ? ` — ${p.summary}` : ''}`).join('\n') || '(empty)'
  }
}

/** Parses the "=== PAGE: path ===" blocks the ingest prompt asks for. */
export function parsePages(
  output: string,
  layout: Layout
): { pages: Array<{ path: string; content: string }>; summary: string; indexEntries: IndexEntry[] } {
  const reserved = new Set([layout.indexFile, layout.logFile, ...layout.schemaFiles].map((f) => f.toLowerCase()))
  const pages: Array<{ path: string; content: string }> = []
  const re = /===\s*PAGE:\s*(.+?)\s*===\r?\n([\s\S]*?)\r?\n===\s*END PAGE\s*===/g
  let m: RegExpExecArray | null
  while ((m = re.exec(output))) {
    let path = m[1].trim().replace(/^\.?\//, '').replace(/\\/g, '/')
    if (layout.wikiDir && !path.startsWith(`${layout.wikiDir}/`)) path = `${layout.wikiDir}/${path}`
    if (!path.toLowerCase().endsWith('.md')) path += '.md'
    if (path.split('/').includes('..') || reserved.has(path.toLowerCase())) continue
    if (path.toLowerCase().startsWith(`${layout.rawDir.toLowerCase()}/`)) continue
    pages.push({ path, content: m[2].replace(/^```(?:markdown|md)?\r?\n|\r?\n```\s*$/g, '').trim() })
  }
  const summary = /===\s*SUMMARY\s*===\s*([\s\S]*)$/.exec(output)?.[1].trim() ?? ''
  const indexEntries: IndexEntry[] = []
  const block = /===\s*INDEX\s*===\r?\n([\s\S]*?)\r?\n===\s*END INDEX\s*===/.exec(output)?.[1] ?? ''
  let heading = ''
  for (const line of block.split(/\r?\n/)) {
    if (/^#{1,6}\s+\S/.test(line)) heading = line.trim()
    else if (/^\s*[-*]\s+\S/.test(line)) indexEntries.push({ heading, line: line.trimEnd() })
  }
  return { pages, summary, indexEntries }
}

export async function ingest(
  root: string,
  paths: string[],
  conn: Connection,
  note: string | undefined,
  emit: (e: IngestEvent) => void,
  signal?: AbortSignal,
  /** Called after every model request, for the usage ledger. Gets the prompt and reply sizes for estimates. */
  onUsage?: (u: Usage, sizes: { promptChars: number; replyChars: number; latencyMs: number }) => void,
  fetchImpl: typeof fetch = fetch
): Promise<void> {
  const layout = detectLayout(root)
  await mkdir(join(root, layout.rawDir), { recursive: true })
  const items = await plan(root, layout.rawDir, paths)
  emit({ type: 'start', total: items.length })
  const schema = readSchema(root)
  const layoutText = describeLayout(root)
  const written = new Set<string>()
  const errors: string[] = []

  for (let i = 0; i < items.length; i++) {
    if (signal?.aborted) break
    const item = items[i]
    const name = basename(item.abs)
    try {
      emit({ type: 'file', index: i, name, stage: 'copying' })
      const rawRel = uniqueRawPath(root, item.rawRel, item.abs)
      const rawAbs = safeResolve(root, rawRel)
      if (rawAbs !== item.abs) {
        await mkdir(join(rawAbs, '..'), { recursive: true })
        await copyFile(item.abs, rawAbs)
      }
      if (!isSupported(rawAbs)) {
        emit({ type: 'file', index: i, name, stage: 'skipped', detail: 'Kept in raw/, but this file type can’t be read yet.' })
        appendLog(root, 'ingest', name, [`Raw: ${rawRel}`, 'Not summarised: this file type can’t be read yet'])
        continue
      }
      emit({ type: 'file', index: i, name, stage: 'reading' })
      const text = (await extractText(rawAbs))?.trim()
      if (!text) {
        emit({ type: 'file', index: i, name, stage: 'skipped', detail: 'No readable text found (a scanned PDF needs OCR).' })
        appendLog(root, 'ingest', name, [`Raw: ${rawRel}`, 'Not summarised: no readable text'])
        continue
      }

      const chunks: string[] = []
      for (let at = 0; at < text.length; at += CHUNK_CHARS) chunks.push(text.slice(at, at + CHUNK_CHARS))
      const summaries: string[] = []
      const indexEntries: IndexEntry[] = []
      const fileWritten: string[] = []
      for (let c = 0; c < chunks.length; c++) {
        emit({ type: 'file', index: i, name, stage: 'writing', detail: chunks.length > 1 ? `part ${c + 1} of ${chunks.length}` : undefined })
        const pages = listPages(root)
        const related = searchPages(pages, `${name} ${chunks[c].slice(0, 4000)}`, 4)
        const prompt = [
          `<schema>\n${schema}\n</schema>`,
          `<layout>\n${layoutText}\n</layout>`,
          `<index path="${layout.indexFile}">\n${indexForPrompt(root, layout, pages)}\n</index>`,
          related.length
            ? `<existing_pages>\n${related.map((p) => `<page path="${p.path}">\n${p.content}\n</page>`).join('\n')}\n</existing_pages>`
            : '',
          `<source path="${rawRel}"${chunks.length > 1 ? ` part="${c + 1} of ${chunks.length}"` : ''}>\n${chunks[c]}\n</source>`,
          note ? `Guidance from the user: ${note}` : '',
          `Today's date is ${localDate()}.`
        ]
          .filter(Boolean)
          .join('\n\n')
        const started = Date.now()
        const { text: out, usage } = await complete(conn, {
          system: INGEST_SYSTEM_PROMPT,
          messages: [{ role: 'user', content: prompt }],
          maxTokens: 16_000,
          signal
        }, fetchImpl)
        onUsage?.(usage, { promptChars: INGEST_SYSTEM_PROMPT.length + prompt.length, replyChars: out.length, latencyMs: Date.now() - started })
        const parsed = parsePages(out, layout)
        if (!parsed.pages.length) throw new Error('The model replied without any wiki pages. Try a more capable model.')
        for (const p of parsed.pages) {
          writePage(root, p.path, p.content)
          written.add(p.path)
          if (!fileWritten.includes(p.path)) fileWritten.push(p.path)
        }
        if (parsed.summary) summaries.push(parsed.summary)
        indexEntries.push(...parsed.indexEntries)
      }
      // The model files each new page under the right heading; anything it left out is appended at the end.
      applyIndexEntries(root, indexEntries, fileWritten)
      updateIndex(root, fileWritten)
      appendLog(root, 'ingest', name, [
        `Raw: ${rawRel}`,
        ...fileWritten.map((p) => `Wrote ${p}`),
        summaries.join(' '),
        'By AI Knowledge Base'
      ])
      emit({ type: 'file', index: i, name, stage: 'done' })
    } catch (err) {
      const msg = `${name}: ${(err as Error).message}`
      errors.push(msg)
      emit({ type: 'file', index: i, name, stage: 'skipped', detail: (err as Error).message })
    }
  }
  emit({ type: 'finished', pagesWritten: [...written], errors })
}
