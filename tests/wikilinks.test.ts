import { describe, expect, it } from 'vitest'
import { preprocessWikiSyntax, resolveWikilink } from '../src/renderer/src/lib/wikilinks'

const files = ['index.md', 'concepts/thermal-vacuum-testing.md', 'entities/thermal-branch.md', 'raw/articles/tvac-notes.md', 'assets/chamber.png']

describe('wikilinks', () => {
  it('converts wikilinks, aliases, embeds and citations', () => {
    expect(preprocessWikiSyntax('See [[concepts/thermal-vacuum-testing|TVAC]] and [[thermal-branch]].')).toBe(
      'See [TVAC](#wl:concepts%2Fthermal-vacuum-testing) and [thermal-branch](#wl:thermal-branch).'
    )
    expect(preprocessWikiSyntax('![[chamber.png]]')).toBe('![chamber.png](#wl:chamber.png)')
    expect(preprocessWikiSyntax('1e-6 torr. ^[raw/articles/tvac-notes.md]')).toBe('1e-6 torr.  [[source]](raw/articles/tvac-notes.md)')
    expect(preprocessWikiSyntax('`[[not a link]]`')).toBe('`[[not a link]]`')
  })

  it('resolves by path, relative path, then name', () => {
    expect(resolveWikilink(files, 'concepts/thermal-vacuum-testing', '')).toBe('concepts/thermal-vacuum-testing.md')
    expect(resolveWikilink(files, 'thermal-branch', 'concepts')).toBe('entities/thermal-branch.md')
    expect(resolveWikilink(files, '../entities/thermal-branch', 'concepts')).toBe('entities/thermal-branch.md')
    expect(resolveWikilink(files, 'chamber.png', '')).toBe('assets/chamber.png')
    expect(resolveWikilink(files, 'nope', '')).toBeNull()
  })
})
