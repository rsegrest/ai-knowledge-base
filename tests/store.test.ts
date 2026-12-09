import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  appendLog, applyIndexEntries, buildWikiContext, createNewWiki, detectLayout, inspectFolder, listPages, listWikiTree, parseFrontMatter, readSchema,
  rebuildIndex, safeResolve, updateIndex, writePage
} from '../src/main/wiki/store'
import { ingest, parsePages } from '../src/main/wiki/ingest'

const FIXTURE = join(__dirname, 'fixtures/obsidian-wiki')
const tmp = (): string => mkdtempSync(join(tmpdir(), 'akb-'))
/** A fresh copy of a wiki in the common top-level layout (SCHEMA.md, index.md, concepts/, entities/ ...). */
const existingWiki = (): string => {
  const d = tmp()
  cpSync(FIXTURE, d, { recursive: true })
  return d
}
function snapshot(root: string): Map<string, string> {
  const out = new Map<string, string>()
  const walk = (dir: string): void => {
    for (const n of readdirSync(dir)) {
      const abs = join(dir, n)
      if (statSync(abs).isDirectory()) walk(abs)
      else out.set(relative(root, abs).split('\\').join('/'), readFileSync(abs, 'utf8'))
    }
  }
  walk(root)
  return out
}

afterEach(() => vi.unstubAllGlobals())

describe('front matter', () => {
  it('reads title, summary and sources list', () => {
    const { meta, body } = parseFrontMatter('---\ntitle: "Thermal Vac"\nsummary: Testing in vacuum.\nsources:\n  - raw/a.pdf\n  - raw/b.docx\n---\n# Body\n')
    expect(meta).toMatchObject({ title: 'Thermal Vac', summary: 'Testing in vacuum.', sources: ['raw/a.pdf', 'raw/b.docx'] })
    expect(body).toBe('# Body\n')
  })
  it('reads an inline sources list', () => {
    expect(parseFrontMatter('---\nsources: [raw/a.md, raw/b.md]\n---\n').meta.sources).toEqual(['raw/a.md', 'raw/b.md'])
  })
})

describe('opening an existing top-level wiki', () => {
  it('detects its layout instead of assuming wiki/', () => {
    expect(detectLayout(existingWiki())).toEqual({
      wikiDir: '',
      rawDir: 'raw',
      indexFile: 'index.md',
      logFile: 'log.md',
      schemaFiles: ['SCHEMA.md'],
      managedIndex: false,
      wikilinks: true
    })
  })

  it('is recognised as a wiki, so nothing is created when it is opened', () => {
    const d = existingWiki()
    expect(inspectFolder(d)).toBe('wiki')
  })

  it('finds every page in every folder, and nothing else', () => {
    const paths = listPages(existingWiki()).map((p) => p.path).sort()
    expect(paths).toEqual(['concepts/thermal-vacuum-testing.md', 'drafts/chamber-schedule.md', 'entities/thermal-branch.md', 'queries/bakeout-duration.md'])
  })

  it('reads its SCHEMA.md as the conventions', () => {
    expect(readSchema(existingWiki())).toContain('Spacecraft thermal engineering')
  })

  it('still works after the old version scaffolded AGENTS.md and an empty wiki/ into it', () => {
    const d = existingWiki()
    mkdirSync(join(d, 'wiki'))
    writeFileSync(join(d, 'wiki/index.md'), '# Index\n')
    writeFileSync(join(d, 'wiki/log.md'), '# Log\n')
    writeFileSync(join(d, 'AGENTS.md'), '# Knowledge base conventions\n')
    const l = detectLayout(d)
    expect(l.wikiDir).toBe('')
    expect(l.indexFile).toBe('index.md')
    expect(listPages(d).map((p) => p.path)).not.toContain('wiki/index.md')
  })

  it('uses its own index in chat context and finds pages', () => {
    const { context, sources } = buildWikiContext(existingWiki(), 'what pressure does the thermal vacuum chamber need?')
    expect(context).toContain('<page path="index.md">')
    expect(context).toContain('Thermal Wiki — Index')
    expect(sources[0].path).toBe('concepts/thermal-vacuum-testing.md')
  })

  it('keeps a hand-made index and only adds missing pages to the end', () => {
    const d = existingWiki()
    const before = readFileSync(join(d, 'index.md'), 'utf8')
    writePage(d, 'entities/jane-doe.md', '---\ntitle: "Jane Doe"\nsummary: Thermal lead.\n---\nJane.')
    updateIndex(d, ['entities/jane-doe.md', 'concepts/thermal-vacuum-testing.md'])
    const after = readFileSync(join(d, 'index.md'), 'utf8')
    expect(after.startsWith(before)).toBe(true)
    expect(after.slice(before.length)).toBe('\n## Added by AI Knowledge Base\n\n- [[entities/jane-doe]] — Jane Doe: Thermal lead.\n')
    rebuildIndex(d)
    expect(readFileSync(join(d, 'index.md'), 'utf8')).toBe(after)
  })

  it('appends to its log in the same format', () => {
    const d = existingWiki()
    const before = readFileSync(join(d, 'log.md'), 'utf8')
    appendLog(d, 'ingest', 'notes.pdf', ['Raw: raw/notes.pdf'])
    const after = readFileSync(join(d, 'log.md'), 'utf8')
    expect(after.startsWith(before)).toBe(true)
    expect(after.slice(before.length)).toMatch(/^\n## \[\d{4}-\d{2}-\d{2}\] ingest \| notes\.pdf\n- Raw: raw\/notes\.pdf\n$/)
  })

  it('refuses to let the model overwrite the index, log, schema or sources', () => {
    const d = existingWiki()
    for (const p of ['index.md', 'log.md', 'SCHEMA.md', 'raw/articles/tvac-notes.md']) expect(() => writePage(d, p, 'x')).toThrow()
  })

  it('ingests a document by changing only what it should', async () => {
    const d = existingWiki()
    const before = snapshot(d)
    const src = join(tmp(), 'bakeout.md')
    writeFileSync(src, '# Bakeout\n\nBakeout lasts 48 hours. Jane Doe leads it.\n')
    const reply = [
      '=== PAGE: entities/jane-doe.md ===\n---\ntitle: "Jane Doe"\ntype: entity\nsources: [raw/bakeout.md]\n---\nLeads bakeouts.\n=== END PAGE ===',
      '=== PAGE: index.md ===\nreplaced!\n=== END PAGE ===',
      '=== PAGE: SCHEMA.md ===\nreplaced!\n=== END PAGE ===',
      '=== INDEX ===\n## Entities\n- [[entities/jane-doe]] — Jane Doe, bakeout lead\n- [[entities/thermal-branch]] — hijacked line for a page that was not written\n=== END INDEX ===',
      '=== SUMMARY ===\nAdded Jane Doe.'
    ].join('\n')
    let sentPrompt = ''
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      sentPrompt = JSON.parse(String(init.body)).messages.at(-1).content
      const enc = new TextEncoder()
      return new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(enc.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: reply } }] })}\n\ndata: [DONE]\n\n`))
            c.close()
          }
        })
      )
    })
    const events: unknown[] = []
    await ingest(d, [src], { kind: 'openai-compatible', baseUrl: 'http://x/v1', apiKey: null, model: 'm' }, undefined, (e) => events.push(e))
    expect(sentPrompt).toContain('Spacecraft thermal engineering')
    expect(sentPrompt).toContain('Wiki pages live at the top level')
    expect(sentPrompt).toContain('entities/')

    const after = snapshot(d)
    const changed = [...after.keys()].filter((k) => before.get(k) !== after.get(k)).sort()
    expect(changed).toEqual(['entities/jane-doe.md', 'index.md', 'log.md', 'raw/bakeout.md'])
    expect(after.get('SCHEMA.md')).toBe(before.get('SCHEMA.md'))
    // Filed under its heading, right after the existing entity; nothing else in the index changed.
    expect(after.get('index.md')).toBe(
      before.get('index.md')!.replace(
        '- [[entities/thermal-branch]] — The thermal branch and who to ask\n',
        '- [[entities/thermal-branch]] — The thermal branch and who to ask\n- [[entities/jane-doe]] — Jane Doe, bakeout lead\n'
      )
    )
    expect(after.get('log.md')!.startsWith(before.get('log.md')!)).toBe(true)
    expect(existsSync(join(d, 'wiki'))).toBe(false)
    expect(existsSync(join(d, 'AGENTS.md'))).toBe(false)
  })
})

describe('index entries from the model', () => {
  it('replaces the line of an updated page and adds new headings at the end', () => {
    const d = existingWiki()
    const before = readFileSync(join(d, 'index.md'), 'utf8')
    applyIndexEntries(
      d,
      [
        { heading: '### Testing', line: '- [[concepts/thermal-vacuum-testing]] — How TVAC tests are run, now with bakeout' },
        { heading: '## Queries', line: '- [[queries/bakeout-duration]] — How long a bakeout lasts' }
      ],
      ['concepts/thermal-vacuum-testing.md', 'queries/bakeout-duration.md']
    )
    expect(readFileSync(join(d, 'index.md'), 'utf8')).toBe(
      before.replace('How TVAC tests are run\n', 'How TVAC tests are run, now with bakeout\n').replace(/\n*$/, '') +
        '\n\n## Queries\n\n- [[queries/bakeout-duration]] — How long a bakeout lasts\n'
    )
  })
})

describe('folders that are not wikis yet', () => {
  it('tells empty folders, wikis and other folders apart', () => {
    const empty = tmp()
    mkdirSync(join(empty, '.git'))
    expect(inspectFolder(empty)).toBe('empty')
    const other = tmp()
    writeFileSync(join(other, 'report.pdf'), '%PDF')
    expect(inspectFolder(other)).toBe('other')
  })

  it('starts a new wiki in the top-level layout', () => {
    const d = tmp()
    createNewWiki(d)
    for (const f of ['SCHEMA.md', 'index.md', 'log.md', 'raw', 'entities', 'concepts', 'comparisons', 'queries']) expect(existsSync(join(d, f))).toBe(true)
    expect(existsSync(join(d, 'wiki'))).toBe(false)
    const l = detectLayout(d)
    expect(l).toMatchObject({ wikiDir: '', managedIndex: true, wikilinks: true, schemaFiles: ['SCHEMA.md'] })
    writePage(d, 'concepts/thermal-vacuum.md', '---\ntitle: Thermal vacuum testing\nsummary: How we run TVAC.\n---\nChamber pressure must reach 1e-6 torr.')
    writePage(d, 'entities/jane-doe.md', '---\ntitle: Jane Doe\n---\nLead.')
    updateIndex(d, ['concepts/thermal-vacuum.md', 'entities/jane-doe.md'])
    const index = readFileSync(join(d, 'index.md'), 'utf8')
    expect(index).toContain('## Concepts\n\n- [[concepts/thermal-vacuum]] — Thermal vacuum testing: How we run TVAC.')
    expect(index).toContain('## Entities\n\n- [[entities/jane-doe]] — Jane Doe')
  })

  it('still reads wikis made by the first version (wiki/ folder, AGENTS.md)', () => {
    const d = tmp()
    mkdirSync(join(d, 'raw'))
    mkdirSync(join(d, 'wiki'))
    writeFileSync(join(d, 'AGENTS.md'), '# conventions')
    writeFileSync(join(d, 'wiki/index.md'), '# Index\n\nThis file is rebuilt by the app; edits here will be replaced.\n')
    writeFileSync(join(d, 'wiki/a.md'), '---\ntitle: A\n---\nalpha')
    expect(detectLayout(d)).toMatchObject({ wikiDir: 'wiki', indexFile: 'wiki/index.md', managedIndex: true, wikilinks: false, schemaFiles: ['AGENTS.md'] })
    rebuildIndex(d)
    expect(readFileSync(join(d, 'wiki/index.md'), 'utf8')).toContain('- [A](a.md)')
  })

  it('tags the file tree by role for a top-level wiki', () => {
    const roles = Object.fromEntries(listWikiTree(existingWiki()).map((n) => [n.name, n.role]))
    expect(roles).toMatchObject({ raw: 'raw', concepts: 'pages', entities: 'pages', queries: 'pages', drafts: 'pages', 'SCHEMA.md': 'schema' })
    expect(roles['index.md']).toBeUndefined()
  })

  it('tags the file tree by role for a wiki/ layout', () => {
    const d = tmp()
    mkdirSync(join(d, 'sources'))
    mkdirSync(join(d, 'wiki'))
    mkdirSync(join(d, 'other'))
    writeFileSync(join(d, 'CLAUDE.md'), '# conventions')
    writeFileSync(join(d, 'wiki/a.md'), '---\ntitle: A\n---\nalpha')
    const roles = Object.fromEntries(listWikiTree(d).map((n) => [n.name, n.role]))
    expect(roles).toEqual({ sources: 'raw', wiki: 'pages', other: undefined, 'CLAUDE.md': 'schema' })
  })

  it('refuses paths outside the root', () => {
    const d = tmp()
    expect(() => safeResolve(d, '../etc/passwd')).toThrow()
    expect(safeResolve(d, 'concepts/a.md')).toBe(join(d, 'concepts/a.md'))
  })
})

describe('ingest output parsing', () => {
  it('keeps the model to page paths and normalises them', () => {
    const layout = detectLayout(existingWiki())
    const out = [
      'Sure! Here you go.',
      '=== PAGE: concepts/alpha.md ===',
      '---\ntitle: Alpha\n---\nText',
      '=== END PAGE ===',
      '=== PAGE: ./entities/beta ===',
      '```markdown\n# Beta\n```',
      '=== END PAGE ===',
      '=== PAGE: index.md ===\nnope\n=== END PAGE ===',
      '=== PAGE: raw/x.md ===\nnope\n=== END PAGE ===',
      '=== PAGE: ../outside.md ===\nnope\n=== END PAGE ===',
      '=== SUMMARY ===',
      'Added two pages.'
    ].join('\n')
    const r = parsePages(out, layout)
    expect(r.pages.map((p) => p.path)).toEqual(['concepts/alpha.md', 'entities/beta.md'])
    expect(r.pages[1].content).toBe('# Beta')
    expect(r.summary).toBe('Added two pages.')
  })
})
