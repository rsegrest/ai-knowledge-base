import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  appendLog, applyIndexEntries, buildWikiContext, createNewWiki, detectLayout, inspectFolder, listPages, listWikiTree, parseFrontMatter, readSchema,
  rebuildIndex, safeResolve, updateIndex, writePage
} from '../src/main/wiki/store'
import { ingest, parsePages } from '../src/main/wiki/ingest'
import { LEGACY_DEFAULT_SCHEMAS } from '../src/shared/prompts'
import { localDate } from '../src/shared/dates'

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
      strayDefaults: [],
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
    // Markdown alone (a code repo with a README) is not enough to treat a folder as a wiki without asking.
    const repo = tmp()
    writeFileSync(join(repo, 'README.md'), '# My tool')
    mkdirSync(join(repo, 'src'))
    expect(inspectFolder(repo)).toBe('notes')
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

describe('the AGENTS.md the first version added to existing wikis', () => {
  const firstVersion = LEGACY_DEFAULT_SCHEMAS[0]
  it('is the exact text that version shipped', () => {
    expect(firstVersion.startsWith('# Knowledge base conventions\n')).toBe(true)
    expect(firstVersion).toContain('People, teams and projects each get their own page.')
  })

  it('is not sent to the model, not a page, and not writable, when the wiki has its own schema', () => {
    const d = existingWiki()
    writeFileSync(join(d, 'AGENTS.md'), firstVersion)
    const l = detectLayout(d)
    expect(l.schemaFiles).toEqual(['SCHEMA.md'])
    expect(l.strayDefaults).toEqual(['AGENTS.md'])
    const schema = readSchema(d)
    expect(schema).toContain('Spacecraft thermal engineering')
    expect(schema).not.toContain('Knowledge base conventions')
    expect(listPages(d).map((p) => p.path)).not.toContain('AGENTS.md')
    expect(() => writePage(d, 'AGENTS.md', 'x')).toThrow()
  })

  it('still counts once the user has edited it', () => {
    const d = existingWiki()
    writeFileSync(join(d, 'AGENTS.md'), firstVersion + '\n- Always cite page numbers.\n')
    expect(detectLayout(d).schemaFiles).toEqual(['SCHEMA.md', 'AGENTS.md'])
  })

  it('is used when it is the only conventions file (a wiki the first version created)', () => {
    const d = tmp()
    mkdirSync(join(d, 'wiki'))
    writeFileSync(join(d, 'AGENTS.md'), firstVersion)
    writeFileSync(join(d, 'wiki/a.md'), '# A')
    expect(detectLayout(d)).toMatchObject({ schemaFiles: ['AGENTS.md'], strayDefaults: [] })
  })
})

describe('chat retrieval', () => {
  /** A wiki where one big page mentions everything, and the answer sits in one section of another page. */
  const crowdedWiki = (): string => {
    const d = existingWiki()
    const filler = Array.from({ length: 400 }, (_, i) => `| PR-${i} | Requirement ${i} from Dana Okafor's worksheet about phone and budget routing | Gap |`).join('\n')
    writeFileSync(join(d, 'concepts/requirements-tracker.md'), `---\ntitle: Requirements tracker\n---\n# Requirements tracker\n\n| ID | Item | Status |\n|---|---|---|\n${filler}\n`)
    const people = Array.from({ length: 30 }, (_, i) => `## Team ${i}\n\n| Name | Role | Email | Phone |\n|---|---|---|---|\n| Person ${i} | Engineer | p${i}@example.org | 555-01${String(i).padStart(2, '0')} |\n`).join('\n')
    writeFileSync(
      join(d, 'entities/key-contacts.md'),
      `---\ntitle: Key contacts\nsummary: People we work with.\n---\n# Key contacts\n\n${people}\n## Budget office\n\n| Name | Role | Email | Phone |\n|---|---|---|---|\n| Dana Okafor | Lead Budget Analyst | dana.okafor@example.org | 555-0199 |\n`
    )
    return d
  }

  it('sends the matching section of a long page instead of letting one big page fill the budget', () => {
    const d = crowdedWiki()
    const { context, sources } = buildWikiContext(d, "What is Dana Okafor's phone number?")
    expect(context).toContain('| Dana Okafor | Lead Budget Analyst | dana.okafor@example.org | 555-0199 |')
    expect(sources.map((s) => s.path)).toContain('entities/key-contacts.md')
    // The unrelated team sections of the contacts page are left out.
    expect(context).not.toContain('Person 17')
    expect(context.length).toBeLessThanOrEqual(48_000)
  })

  it('keeps table headers when it splits a long table', () => {
    const d = crowdedWiki()
    const { context } = buildWikiContext(d, 'PR-350 requirement status')
    expect(context).toContain('PR-350')
    const page = context.slice(context.indexOf('<page path="concepts/requirements-tracker.md"'))
    expect(page).toContain('| ID | Item | Status |')
  })

  it('still includes the index, after the pages', () => {
    const { context } = buildWikiContext(existingWiki(), 'thermal vacuum chamber pressure')
    expect(context.indexOf('<page path="concepts/thermal-vacuum-testing.md"')).toBeLessThan(context.indexOf('<page path="index.md">'))
  })

  it('reports how many pages it searched, so chat can warn when there are none', () => {
    expect(buildWikiContext(existingWiki(), 'anything').pagesSearched).toBe(4)
    expect(buildWikiContext(tmp(), 'anything').pagesSearched).toBe(0)
  })
})

describe('generated output and .akbignore', () => {
  it('leaves build/, dist/ and _archive/ out of pages at any depth, but keeps them in the file tree', () => {
    const d = existingWiki()
    for (const f of ['team-shareable/build/assembled/devguide.md', 'dist/x.md', '_archive/old.md', 'team-shareable/source/devguide.md']) {
      mkdirSync(join(d, f, '..'), { recursive: true })
      writeFileSync(join(d, f), '# Dev guide\n')
    }
    const paths = listPages(d).map((p) => p.path)
    expect(paths).toContain('team-shareable/source/devguide.md')
    expect(paths.filter((p) => /build|dist|_archive/.test(p))).toEqual([])
    expect(listWikiTree(d).map((n) => n.name)).toContain('dist')
  })

  it('reads extra rules from .akbignore: names anywhere, paths from the root, ! to re-include', () => {
    const d = existingWiki()
    writeFileSync(join(d, '.akbignore'), '# private\ndrafts\nqueries/bakeout-duration.md\n!build\n')
    mkdirSync(join(d, 'build'))
    writeFileSync(join(d, 'build/notes.md'), '# Build notes')
    const paths = listPages(d).map((p) => p.path).sort()
    expect(paths).toEqual(['build/notes.md', 'concepts/thermal-vacuum-testing.md', 'entities/thermal-branch.md'])
  })
})

describe('local dates', () => {
  it('uses the local calendar day, not UTC', () => {
    // 23:30 local on Dec 8 is already Dec 9 in UTC west of Greenwich.
    expect(localDate(new Date(2026, 11, 8, 23, 30))).toBe('2026-12-08')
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
