/** Helpers for knowledge-base-relative paths (always forward slashes). */

export function dirOf(path: string): string {
  const i = path.lastIndexOf('/')
  return i === -1 ? '' : path.slice(0, i)
}

export function extOf(path: string): string {
  const name = path.split('/').pop() ?? ''
  const i = name.lastIndexOf('.')
  return i <= 0 ? '' : name.slice(i + 1).toLowerCase()
}

/** Joins a link found in a document onto the folder of that document, resolving ./ and ../ */
export function resolveRel(base: string, href: string): string {
  const clean = decodeURIComponent(href.split('#')[0].split('?')[0])
  const parts = (clean.startsWith('/') ? clean.slice(1) : base ? `${base}/${clean}` : clean).split('/')
  const out: string[] = []
  for (const p of parts) {
    if (!p || p === '.') continue
    if (p === '..') out.pop()
    else out.push(p)
  }
  return out.join('/')
}

export const isExternal = (href: string): boolean => /^[a-z][a-z0-9+.-]*:/i.test(href)

/** URL the viewer can load an image or PDF from. */
export function fileUrl(rel: string): string {
  return `kb-file://local/${rel.split('/').map(encodeURIComponent).join('/')}`
}

export type ViewKind = 'markdown' | 'text' | 'image' | 'pdf' | 'html' | 'external'

const TEXT = new Set(['txt', 'csv', 'tsv', 'json', 'yaml', 'yml', 'xml', 'log', 'ini', 'toml', 'py', 'js', 'ts', 'tsx', 'jsx', 'sh', 'c', 'h', 'cpp', 'java', 'go', 'rs', 'sql', 'tex', 'rst'])
const IMAGE = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'avif'])

export function viewKind(path: string): ViewKind {
  const ext = extOf(path)
  if (ext === 'md' || ext === 'markdown') return 'markdown'
  if (IMAGE.has(ext)) return 'image'
  if (ext === 'pdf') return 'pdf'
  if (ext === 'html' || ext === 'htm') return 'html'
  if (TEXT.has(ext)) return 'text'
  return 'external'
}
