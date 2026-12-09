import yaml from 'js-yaml'
import type { OrgChartData, OrgMember, OrgPerson, OrgUnit } from '@shared/types'
import { listPages } from './store'

/**
 * Builds the org chart from the wiki's own pages: every page whose front matter says
 * `kind: org-unit` or `kind: person` (the format is described in the default SCHEMA.md).
 * Links between them are wikilinks ("[[org-thermal]]") or page paths, matched by file name.
 */

const FRONT = /^---\r?\n([\s\S]*?)\r?\n---/
const KIND = /^kind:\s*["']?(org-unit|person)["']?\s*$/m

const str = (v: unknown): string | undefined => {
  if (v === undefined || v === null || v === '') return undefined
  return typeof v === 'string' ? v : String(v)
}
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null || v === '' ? [] : [v])
const slugOf = (path: string): string => path.split('/').pop()!.replace(/\.md$/i, '')

/** "[[org-thermal]]", "[[entities/org/org-thermal|Thermal]]", "entities/org/org-thermal.md" -> "org-thermal". */
export function linkTarget(v: unknown): string | null {
  const s = str(v)?.trim()
  if (!s) return null
  const inner = /^\[\[([^\]|#]+)/.exec(s)?.[1] ?? /\]\(([^)#]+)/.exec(s)?.[1] ?? s
  return slugOf(inner.trim()).toLowerCase() || null
}

function member(m: unknown, personPath: (slug: string | null) => string | null): OrgMember | null {
  if (typeof m === 'string') return { name: m, leader: false, vacant: /^vacant$/i.test(m), person: null }
  if (!m || typeof m !== 'object') return null
  const o = m as Record<string, unknown>
  const name = str(o.name)
  if (!name) return null
  return {
    name,
    nameAsShown: str(o.name_as_shown),
    role: str(o.role),
    team: str(o.team),
    leader: o.leader === true,
    vacant: o.vacant === true || /^vacant$/i.test(name),
    person: personPath(linkTarget(o.person)),
    email: str(o.email),
    phone: str(o.phone),
    mobile: str(o.mobile),
    note: str(o.note),
    source: str(o.source)
  }
}

export function buildOrgChart(root: string): OrgChartData {
  const errors: OrgChartData['errors'] = []
  const units: Array<{ unit: OrgUnit; raw: Record<string, unknown> }> = []
  const people: Array<{ person: OrgPerson; raw: Record<string, unknown> }> = []
  for (const page of listPages(root)) {
    const fm = FRONT.exec(page.content)?.[1]
    if (!fm || !KIND.test(fm)) continue
    let d: Record<string, unknown>
    try {
      // JSON schema: dates and numbers-looking values stay as written.
      d = (yaml.load(fm, { schema: yaml.JSON_SCHEMA }) ?? {}) as Record<string, unknown>
    } catch (err) {
      errors.push({ path: page.path, message: String((err as Error).message).split('\n')[0] })
      continue
    }
    const slug = slugOf(page.path).toLowerCase()
    if (d.kind === 'org-unit')
      units.push({
        raw: d,
        unit: {
          path: page.path,
          slug,
          title: str(d.title) ?? page.title,
          code: str(d.code),
          parent: linkTarget(d.parent),
          division: str(d.division),
          successor: str(d.successor_2027 ?? d.successor),
          teams: list(d.teams)
            .map((t) => (typeof t === 'string' ? { name: t } : (t as Record<string, unknown>)))
            .filter((t) => t && str((t as Record<string, unknown>).name))
            .map((t) => ({ name: str((t as Record<string, unknown>).name)!, lead: str((t as Record<string, unknown>).lead), note: str((t as Record<string, unknown>).note) })),
          members: [],
          contested: d.contested === true
        }
      })
    else
      people.push({
        raw: d,
        person: {
          path: page.path,
          slug,
          name: str(d.title) ?? str(d.name) ?? page.title,
          org: linkTarget(d.org),
          alsoListed: list(d.also_listed).map(linkTarget).filter((x): x is string => !!x),
          worksWith: list(d.works_with).map(linkTarget).filter((x): x is string => !!x),
          jobTitle: str(d.job_title),
          role: str(d.dt_role ?? d.role),
          email: str(d.email),
          phone: str(d.phone),
          office: str(d.office),
          employer: str(d.employer),
          reportsTo: str(d.reports_to),
          contested: d.contested === true
        }
      })
  }
  const personBySlug = new Map(people.map((p) => [p.person.slug, p.person.path]))
  const unitSlugs = new Set(units.map((u) => u.unit.slug))
  for (const { unit, raw } of units) {
    unit.members = list(raw.members)
      .map((m) => member(m, (s) => (s ? (personBySlug.get(s) ?? null) : null)))
      .filter((m): m is OrgMember => !!m)
    // A parent that doesn't exist (or points at itself) makes this a top-level unit.
    if (unit.parent && (!unitSlugs.has(unit.parent) || unit.parent === unit.slug)) unit.parent = null
  }
  // Break parent cycles, so the tree always has a top.
  const parentOf = new Map(units.map((u) => [u.unit.slug, u.unit.parent]))
  for (const { unit } of units) {
    const seen = new Set<string>([unit.slug])
    let p = unit.parent
    while (p) {
      if (seen.has(p)) {
        unit.parent = null
        parentOf.set(unit.slug, null)
        break
      }
      seen.add(p)
      p = parentOf.get(p) ?? null
    }
  }
  for (const { person } of people) {
    if (person.org && !unitSlugs.has(person.org)) person.org = null
    person.alsoListed = person.alsoListed.filter((s) => unitSlugs.has(s))
    person.worksWith = person.worksWith.filter((s) => unitSlugs.has(s))
  }
  const byTitle = (a: { title?: string; name?: string }, b: { title?: string; name?: string }): number =>
    (a.title ?? a.name ?? '').localeCompare(b.title ?? b.name ?? '')
  return { units: units.map((u) => u.unit).sort(byTitle), people: people.map((p) => p.person).sort(byTitle), errors }
}
