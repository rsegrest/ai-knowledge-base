import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { fileUrl, isExternal, resolveRel } from '../lib/paths'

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
  const { meta, body } = splitFrontMatter(text)
  const sources = meta.filter(([k]) => k === 'sources').map(([, v]) => v)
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
              {sources.map((s) => (
                <button key={s} className="chip" onClick={() => onOpen(resolveRel('', s))}>
                  {s.split('/').pop()}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) => {
            if (!href) return <span>{children}</span>
            if (isExternal(href))
              return (
                <a href={href} target="_blank" rel="noreferrer">
                  {children}
                </a>
              )
            // Chat answers cite paths from the root (wiki/..., raw/...); pages link relative to themselves.
            const fromRoot = /^(wiki|raw)\//.test(href) ? resolveRel('', href) : resolveRel(base, href)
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
            return <img alt={alt ?? ''} src={!s || isExternal(s) ? s : fileUrl(resolveRel(base, s))} />
          }
        }}
      >
        {body}
      </ReactMarkdown>
    </div>
  )
}
