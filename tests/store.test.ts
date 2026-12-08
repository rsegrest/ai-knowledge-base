import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildWikiContext, ensureKnowledgeBase, listPages, parseFrontMatter, rebuildIndex, safeResolve, writePage } from '../src/main/wiki/store'
import { parsePages } from '../src/main/wiki/ingest'

const kb = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'akb-'))
  ensureKnowledgeBase(d)
  return d
}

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

describe('knowledge base store', () => {
  it('creates the standard layout', () => {
    const d = kb()
    expect(readFileSync(join(d, 'AGENTS.md'), 'utf8')).toContain('Knowledge base conventions')
    expect(readFileSync(join(d, 'wiki/index.md'), 'utf8')).toContain('0 pages')
  })

  it('refuses paths outside the root', () => {
    const d = kb()
    expect(() => safeResolve(d, '../etc/passwd')).toThrow()
    expect(safeResolve(d, 'wiki/a.md')).toBe(join(d, 'wiki/a.md'))
  })

  it('indexes pages and finds them for a question', () => {
    const d = kb()
    writePage(d, 'wiki/thermal-vacuum.md', '---\ntitle: Thermal vacuum testing\nsummary: How we run TVAC.\nsources:\n  - raw/tvac.pdf\n---\nChamber pressure must reach 1e-6 torr.')
    writePage(d, 'wiki/budget.md', '---\ntitle: Budget\n---\nFiscal year planning.')
    rebuildIndex(d)
    expect(listPages(d)).toHaveLength(2)
    expect(readFileSync(join(d, 'wiki/index.md'), 'utf8')).toContain('[Thermal vacuum testing](thermal-vacuum.md)')
    const { sources, context } = buildWikiContext(d, 'what chamber pressure for thermal testing?')
    expect(sources[0].path).toBe('wiki/thermal-vacuum.md')
    expect(context).toContain('1e-6 torr')
    expect(sources.map((s) => s.path)).not.toContain('wiki/budget.md')
  })

  it('leaves log and index out of the page list', () => {
    const d = kb()
    writeFileSync(join(d, 'wiki/log.md'), '# Log')
    expect(listPages(d)).toHaveLength(0)
  })
})

describe('ingest output parsing', () => {
  it('extracts pages and summary, normalising paths', () => {
    const out = [
      'Sure! Here you go.',
      '=== PAGE: wiki/alpha.md ===',
      '---\ntitle: Alpha\n---\nText',
      '=== END PAGE ===',
      '=== PAGE: beta ===',
      '```markdown\n# Beta\n```',
      '=== END PAGE ===',
      '=== PAGE: wiki/index.md ===\nnope\n=== END PAGE ===',
      '=== SUMMARY ===',
      'Added two pages.'
    ].join('\n')
    const r = parsePages(out)
    expect(r.pages.map((p) => p.path)).toEqual(['wiki/alpha.md', 'wiki/beta.md'])
    expect(r.pages[1].content).toBe('# Beta')
    expect(r.summary).toBe('Added two pages.')
  })
})
