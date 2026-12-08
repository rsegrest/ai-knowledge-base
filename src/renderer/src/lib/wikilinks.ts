import { createContext } from 'react'
import type { FileNode } from '@shared/types'

/** Every file path in the open wiki, so [[wikilinks]] can be resolved to real files. */
export const WikiFiles = createContext<string[]>([])

export function flattenTree(nodes: FileNode[], out: string[] = []): string[] {
  for (const n of nodes) {
    if (n.isDir) flattenTree(n.children ?? [], out)
    else out.push(n.path)
  }
  return out
}

export const WIKILINK_PREFIX = '#wl:'

/**
 * Turns Obsidian-style [[target]], [[target|label]] and ^[raw/source] citations into ordinary
 * markdown links the viewer can follow. Code spans and fenced blocks are left alone.
 */
export function preprocessWikiSyntax(md: string): string {
  return md
    .split(/(```[\s\S]*?```|`[^`\n]*`)/g)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part
            .replace(/(!?)\[\[([^\]|\n]+?)(?:\|([^\]\n]+))?\]\]/g, (_m, bang: string, target: string, label?: string) => {
              const shown = (label ?? target.split('/').pop() ?? target).trim()
              return `${bang}[${shown.replace(/[[\]]/g, '')}](${WIKILINK_PREFIX}${encodeURIComponent(target.trim())})`
            })
            .replace(/\^\[([^\]\n]+)\]/g, (_m, src: string) => {
              const s = src.trim()
              return /^(raw|sources)\//.test(s) ? ` [[source]](${s.split('/').map(encodeURIComponent).join('/')})` : `^[${s}]`
            })
    )
    .join('')
}

/** Finds the file a wikilink points to: exact path, path relative to the page, then file name anywhere. */
export function resolveWikilink(files: string[], target: string, base: string): string | null {
  const t = target.split('#')[0].replace(/^\.?\//, '')
  const withMd = /\.[a-z0-9]+$/i.test(t) ? [t] : [`${t}.md`, t]
  const lowerFiles = new Map(files.map((f) => [f.toLowerCase(), f]))
  const tryPath = (p: string): string | null => lowerFiles.get(normalise(p).toLowerCase()) ?? null
  for (const c of withMd) {
    const hit = tryPath(c) ?? (base ? tryPath(`${base}/${c}`) : null)
    if (hit) return hit
  }
  const name = withMd[0].split('/').pop()!.toLowerCase()
  return files.find((f) => f.toLowerCase().endsWith(`/${name}`) || f.toLowerCase() === name) ?? null
}

function normalise(p: string): string {
  const out: string[] = []
  for (const part of p.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') out.pop()
    else out.push(part)
  }
  return out.join('/')
}
