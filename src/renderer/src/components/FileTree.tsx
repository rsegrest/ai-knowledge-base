import { useState } from 'react'
import type { FileNode } from '@shared/types'

interface Props {
  nodes: FileNode[]
  activePath: string | null
  onOpen: (path: string) => void
}

function labelFor(node: FileNode, depth: number): string {
  if (depth !== 0) return node.name
  if (node.role === 'schema') return `Conventions (${node.name})`
  if (node.role === 'raw') return 'Original files'
  if (node.role === 'pages' && node.name === 'wiki') return 'Wiki pages'
  return node.name
}

function Row({ node, depth, activePath, onOpen }: { node: FileNode; depth: number } & Omit<Props, 'nodes'>): React.JSX.Element {
  const [open, setOpen] = useState(depth === 0 && node.role === 'pages')
  const label = labelFor(node, depth)
  return (
    <>
      <div
        className={`tree-row ${activePath === node.path ? 'active' : ''}`}
        style={{ paddingLeft: 8 + depth * 14 }}
        title={node.path}
        onClick={() => (node.isDir ? setOpen(!open) : onOpen(node.path))}
        onContextMenu={(e) => {
          e.preventDefault()
          window.api.reveal(node.path)
        }}
      >
        <span className="tree-icon">{node.isDir ? (open ? '▾' : '▸') : '·'}</span>
        <span className="tree-name">{label}</span>
      </div>
      {node.isDir && open && node.children?.map((c) => <Row key={c.path} node={c} depth={depth + 1} activePath={activePath} onOpen={onOpen} />)}
    </>
  )
}

export default function FileTree({ nodes, activePath, onOpen }: Props): React.JSX.Element {
  if (!nodes.length) return <div className="muted pad">No files yet. Drop files anywhere in the window to add them.</div>
  return (
    <div className="tree">
      {nodes.map((n) => (
        <Row key={n.path} node={n} depth={0} activePath={activePath} onOpen={onOpen} />
      ))}
    </div>
  )
}
