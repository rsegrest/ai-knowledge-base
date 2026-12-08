import { useContext } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { fileUrl, isExternal, resolveRel } from '../lib/paths'
import { WIKILINK_PREFIX, WikiFiles, preprocessWikiSyntax, resolveWikilink } from '../lib/wikilinks'

interface Props {
  text: string
  /** Folder that relative links are resolved against ('' = knowledge base root). */
  base: string
  onOpen: (path: string) => void
}

/** Strips YAML front matter for display; it is shown as a small header instead. */
function splitFrontMatter(text: string): { meta: Array<[string, string]>; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text)
  if (!m) return { meta: [], body: text }
  const meta: Array<[string, string]> = []
  let listKey = ''
  for (const line of m[1].split(/\r?\n/)) {
    const item = /^\s+-\s+(.*)$/.exec(line)
    if (item && listKey) {
      meta.push([listKey, item[1].trim()])
      continue
    }
    const kv = /^([A-Za-z_]+):\s*(.*)$/.exec(line)
    if (!kv) continue
    listKey = kv[2] ? '' : kv[1]
    if (kv[2]) meta.push([kv[1], kv[2].replace(/^["']|["']$/g, '')])
  }
  return { meta, body: text.slice(m[0].length) }
}

export default function Markdown({ text, base, onOpen }: Props): React.JSX.Element {
  const files = useContext(WikiFiles)
  const { meta, body: rawBody } = splitFrontMatter(text)
  const body = preprocessWikiSyntax(rawBody)
  // sources can be a YAML list or an inline [a, b] list
  const sources = meta
    .filter(([k]) => k === 'sources')
    .flatMap(([, v]) => v.replace(/^\[|\]$/g, '').split(','))
    .map((v) => v.trim().replace(/^["']|["']$/g, ''))
    .filter(Boolean)
  const other = meta.filter(([k]) => k !== 'sources' && k !== 'title')
  return (
    <div className="markdown">
      {(other.length > 0 || sources.length > 0) && (
        <div className="front-matter">
          {other.map(([k, v]) => (
            <div key={k}>
              <span className="fm-key">{k}</span> {v}
            </div>
          ))}
          {sources.length > 0 && (
            <div>
              <span className="fm-key">sources</span>{' '}
              {sources.map((s) =>
                /^(raw|sources)\//.test(s) ? (
                  <button key={s} className="chip" onClick={() => onOpen(resolveRel('', s))}>
                    {s.split('/').pop()}
                  </button>
                ) : (
                  <span key={s} className="chip plain">
                    {s}
                  </span>
                )
              )}
            </div>
          )}
        </div>
      )}
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) => {
            if (!href) return <span>{children}</span>
            if (href.startsWith(WIKILINK_PREFIX)) {
              const target = decodeURIComponent(href.slice(WIKILINK_PREFIX.length))
              const found = resolveWikilink(files, target, base)
              return found ? (
                <a
                  href="#"
                  className="kb-link"
                  title={found}
                  onClick={(e) => {
                    e.preventDefault()
                    onOpen(found)
                  }}
                >
                  {children}
                </a>
              ) : (
                <span className="kb-link missing" title={`No page named ${target} in this wiki`}>
                  {children}
                </span>
              )
            }
            if (isExternal(href))
              return (
                <a href={href} target="_blank" rel="noreferrer">
                  {children}
                </a>
              )
            // Chat answers cite paths from the root (wiki/..., raw/...); pages link relative to themselves.
            const fromRoot = /^(wiki|raw|sources)\//.test(href) || !base ? resolveRel('', href) : resolveRel(base, href)
            return (
              <a
                href="#"
                className="kb-link"
                title={fromRoot}
                onClick={(e) => {
                  e.preventDefault()
                  onOpen(fromRoot)
                }}
              >
                {children}
              </a>
            )
          },
          img: ({ src, alt }) => {
            const s = typeof src === 'string' ? src : ''
            if (s.startsWith(WIKILINK_PREFIX)) {
              const found = resolveWikilink(files, decodeURIComponent(s.slice(WIKILINK_PREFIX.length)), base)
              return found ? <img alt={alt ?? ''} src={fileUrl(found)} /> : <span className="muted">{alt}</span>
            }
            return <img alt={alt ?? ''} src={!s || isExternal(s) ? s : fileUrl(resolveRel(base, s))} />
          }
        }}
      >
        {body}
      </ReactMarkdown>
    </div>
  )
}
