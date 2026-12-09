import { cpSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildOrgChart, linkTarget } from '../src/main/wiki/org'
import { listPages } from '../src/main/wiki/store'

const wiki = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'akb-org-'))
  cpSync(join(__dirname, 'fixtures/org-wiki'), d, { recursive: true })
  return d
}

describe('org chart from wiki pages', () => {
  it('reads org units and people from their front matter', () => {
    const d = buildOrgChart(wiki())
    expect(d.units.map((u) => u.slug).sort()).toEqual(['org-loop-a', 'org-loop-b', 'org-thermal', 'org-tvac'])
    expect(d.people.map((p) => p.slug).sort()).toEqual(['person-ada-park', 'person-jane-doe'])
    const tvac = d.units.find((u) => u.slug === 'org-tvac')!
    expect(tvac).toMatchObject({ code: 'TD2', parent: 'org-thermal', contested: true, teams: [{ name: 'Chamber Team', lead: 'Jane Doe' }] })
    expect(tvac.members.map((m) => [m.name, m.leader, m.vacant, m.person])).toEqual([
      ['Bo Lin', true, false, null],
      ['Vacant', true, true, null],
      ['Jane Doe', false, false, 'people/person-jane-doe.md'],
      ['Sam Roe', false, false, null],
      ['Lee Wu', false, false, null]
    ])
    expect(tvac.members[3].phone).toBe('555-0101')
  })

  it('links people to orgs and drops links to orgs that do not exist', () => {
    const jane = buildOrgChart(wiki()).people.find((p) => p.slug === 'person-jane-doe')!
    expect(jane).toMatchObject({ org: 'org-tvac', alsoListed: ['org-thermal'], email: 'jane.doe@example.org', office: 'Bldg 1 Rm 2', contested: true })
  })

  it('reports pages whose front matter cannot be read instead of failing', () => {
    expect(buildOrgChart(wiki()).errors.map((e) => e.path)).toEqual(['org/org-broken.md'])
  })

  it('breaks parent loops so every unit is reachable from the top', () => {
    const d = buildOrgChart(wiki())
    const loop = d.units.filter((u) => u.slug.startsWith('org-loop'))
    expect(loop.filter((u) => u.parent === null).length).toBeGreaterThanOrEqual(1)
  })

  it('understands every link form the schema allows', () => {
    expect(linkTarget('[[org-thermal]]')).toBe('org-thermal')
    expect(linkTarget('[[entities/org/org-thermal|Thermal]]')).toBe('org-thermal')
    expect(linkTarget('entities/org/org-thermal.md')).toBe('org-thermal')
    expect(linkTarget('[Thermal](entities/org/org-thermal.md)')).toBe('org-thermal')
    expect(linkTarget('')).toBeNull()
  })

  it('returns nothing for a wiki without org pages', () => {
    const d = mkdtempSync(join(tmpdir(), 'akb-org-'))
    expect(buildOrgChart(d)).toEqual({ units: [], people: [], errors: [] })
  })

  it('still lets chat find org pages as ordinary pages', () => {
    expect(listPages(wiki()).map((p) => p.path)).toContain('org/org-tvac.md')
  })
})
