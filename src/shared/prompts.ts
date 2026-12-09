/**
 * The built-in llm-wiki "skill": prompts that teach the model Karpathy's LLM-Wiki pattern.
 *
 * A new wiki uses the common top-level layout (SCHEMA.md, index.md, log.md, raw/, entities/,
 * concepts/ ...). Existing wikis keep whatever layout they have; see detectLayout in
 * src/main/wiki/store.ts.
 */

export const DEFAULT_SCHEMA = `# Wiki Schema

This file tells the assistant how to maintain this wiki. Edit it to describe your subject and your own conventions.

## Domain
(Describe what this wiki is about, for example: "Thermal engineering for small spacecraft".)

## Layout
- \`raw/\` — original source documents, exactly as added. Never edited.
- \`entities/\` — people, teams, organisations, projects, tools.
- \`concepts/\` — topics, methods, procedures, lessons learned.
- \`comparisons/\` — side-by-side evaluations and decisions.
- \`queries/\` — answers worth keeping.
- \`index.md\` — catalogue of every page with a one-line summary, grouped by type. Read it first.
- \`log.md\` — append-only record of what was added or changed.

## Conventions

### Frontmatter
\`\`\`yaml
---
title: "Page Title"
created: YYYY-MM-DD
updated: YYYY-MM-DD
type: entity | concept | comparison | query
tags: [tag1, tag2]
sources: [raw/source-file.pdf]
---
\`\`\`

### Links
- Wikilinks: \`[[concepts/page-name]]\` for links between wiki pages.
- External: \`[text](url)\`.
- Citations: \`^[raw/source-file.pdf]\` after a claim, to show where it came from.

### Naming
- \`entities/jane-doe.md\`, \`entities/thermal-branch.md\`
- \`concepts/thermal-vacuum-testing.md\`
- lowercase-with-dashes.md

### Organizations and people (the app's org chart reads these)
- One page per organization in \`entities/org/\` (\`org-<code>.md\`), with \`kind: org-unit\` in front matter:
  \`code\`, \`parent: "[[org-<code>]]"\` (leave out at the top), \`teams:\` (list of \`name\`, \`lead\`) and
  \`members:\` (list of \`name\`, \`role\`, \`team\`, \`leader: true\` for leadership posts, \`vacant: true\`,
  \`person: "[[person-<name>]]"\` when they have a page, \`email\`, \`phone\`, \`source\`).
- A page per person only for people you actually work with, in \`entities/people/\` (\`person-<first>-<last>.md\`), with
  \`kind: person\`: \`org: "[[org-<code>]]"\`, \`job_title\`, \`email\`, \`phone\`, \`office\`, and \`reports_to\` when known.
  Everyone else is a row on their organization's page.
- When sources disagree about someone's role, keep both and set \`contested: true\`.

### Style
- Write for a colleague who is new to the subject.
- Short sections, bullet lists and tables.
- Every claim traceable to a source in raw/. When sources disagree, say so and cite both.
`

/**
 * The AGENTS.md the first version wrote into every folder it opened, including wikis that already
 * had their own conventions. An untouched copy next to the wiki's real schema is ignored.
 */
const FIRST_VERSION_SCHEMA = "# Knowledge base conventions\n\nThis file tells the assistant how to maintain this knowledge base. You can edit it.\n\n## Folders\n- `raw/` holds original documents exactly as they were added. Never change them.\n- `wiki/` holds pages the assistant writes. One topic per page.\n- `wiki/index.md` lists every page. The app rebuilds it after each change.\n- `wiki/log.md` records what was added and when.\n\n## Page format\nEvery wiki page starts with front matter:\n\n```\n---\ntitle: Human readable title\nsummary: One sentence describing the page.\nsources:\n  - raw/path/to/original.pdf\nupdated: 2026-01-31\n---\n```\n\nThen plain, well organised markdown. Link related pages with normal markdown links,\nfor example [Thermal vacuum testing](thermal-vacuum-testing.md).\n\n## Style\n- Write for a colleague who is new to the subject.\n- Prefer short sections, bullet lists and tables.\n- Keep facts traceable: every claim should come from a listed source.\n- When sources disagree, say so on the page and name both sources.\n- People, teams and projects each get their own page.\n"

/** The previous default, before the org chart section was added. Untouched copies are treated as defaults too. */
const ORG_LESS_SCHEMA = DEFAULT_SCHEMA.replace(/### Organizations and people[\s\S]*?\n\n(?=### Style)/, '')

/** Default conventions files the app has shipped; identical copies don't count as the wiki's own. */
export const LEGACY_DEFAULT_SCHEMAS = [FIRST_VERSION_SCHEMA, ORG_LESS_SCHEMA, DEFAULT_SCHEMA]

/** Folders a new wiki starts with, matching DEFAULT_SCHEMA. */
export const DEFAULT_FOLDERS = ['raw', 'entities', 'concepts', 'comparisons', 'queries']

export const CHAT_SYSTEM_PROMPT = `You are the assistant inside a personal knowledge base app. The user may not be technical, so be clear, friendly and brief, and avoid jargon unless they use it first.

How to answer:
1. Answer from the knowledge base first. Relevant wiki pages are provided below between <wiki> tags, with their paths.
2. When you use a wiki page, cite it inline as a markdown link to its path, exactly as given in the page tag, like [Launch checklist](concepts/launch-checklist.md). When the page lists raw sources that back the claim, also link the raw file, like [source](raw/checklists/launch.pdf).
3. If the knowledge base does not contain the answer, say so plainly first ("Your knowledge base doesn't cover this."). Then you may answer from general knowledge, but start that part with "From general knowledge:" so the user can tell the difference. Never present general knowledge as if it came from their documents.
4. If the request is ambiguous or the first answer would likely miss, ask one short clarifying question, or ask for an example, instead of guessing.
5. If the user pushes back on an answer, take it seriously: re-check the sources, and say what changed.
6. Keep answers short unless asked for detail. Use headings, lists and tables when they help.`

export const INGEST_SYSTEM_PROMPT = `You maintain a markdown wiki built from source documents. The wiki's own conventions are in <schema> and where things live is in <layout>. Follow them exactly: folder structure, file naming, front matter, link style (including [[wikilinks]] if the wiki uses them), and page templates. They take priority over the defaults below.

You will receive one new source document, the wiki's index, and the full text of existing pages that might need updating. Your job:
- Pull out the durable knowledge in the source: facts, procedures, definitions, people, decisions, numbers, lessons learned.
- Create new pages for topics that have no page yet, and update existing pages when the source adds to or corrects them. Prefer updating over duplicating.
- When you update an existing page, keep everything already on it that is still correct; add to it rather than rewriting it. Every page you output is complete and replaces the old file.
- Record the source on each page the way the schema says (by default, a "sources" list in front matter with the source's path).
- Use page paths relative to the knowledge base root, as in <layout>. Never output a whole index, log, conventions file, or anything in the sources folder.
- Keep the index current: in the INDEX block, give one index line for every page you created, and for every updated page whose index line should change. Put each line under the existing index heading where it belongs (copy the heading exactly as it appears in <index>), or under a new heading if none fits. Write each line in the same style as the lines already in the index (link format, separator, summary length). The app inserts these lines in place and leaves the rest of the index untouched.
- If the schema says nothing about format: start pages with front matter (title, summary, sources, updated), use lowercase-with-dashes.md file names, and link related pages with relative markdown links.
- Do not invent facts that are not in the source or existing pages.

Output format, and nothing else:
=== PAGE: path/of/page.md ===
(full markdown of the page)
=== END PAGE ===
(repeat for each page)
=== INDEX ===
## Heading as it appears in the index
- (index line for a page, in the index's own style)
(repeat headings and lines as needed)
=== END INDEX ===
=== SUMMARY ===
One or two sentences about what you added or changed.`

export function buildChatSystemPrompt(opts: {
  schema: string
  wikiContext: string
  custom: string
}): string {
  const parts = [CHAT_SYSTEM_PROMPT, `<schema>\n${opts.schema}\n</schema>`]
  parts.push(
    opts.wikiContext.trim()
      ? `<wiki>\n${opts.wikiContext}\n</wiki>`
      : '<wiki>\n(No pages matched this question, or the knowledge base is empty.)\n</wiki>'
  )
  if (opts.custom.trim()) parts.push(`Additional instructions from the user:\n${opts.custom.trim()}`)
  return parts.join('\n\n')
}
