import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'

const TEXT_EXT = new Set([
  '.md', '.markdown', '.txt', '.text', '.csv', '.tsv', '.json', '.yaml', '.yml', '.xml', '.html', '.htm',
  '.log', '.ini', '.cfg', '.toml', '.rst', '.adoc', '.tex',
  '.py', '.js', '.ts', '.tsx', '.jsx', '.java', '.c', '.h', '.cpp', '.hpp', '.cs', '.go', '.rs', '.rb',
  '.m', '.f90', '.sh', '.ps1', '.sql', '.r'
])

export function isSupported(path: string): boolean {
  const ext = extname(path).toLowerCase()
  return TEXT_EXT.has(ext) || ext === '.pdf' || ext === '.docx'
}

/** Returns plain text for a source file, or null when the format isn't readable yet. */
export async function extractText(path: string): Promise<string | null> {
  const ext = extname(path).toLowerCase()
  if (TEXT_EXT.has(ext)) {
    const text = await readFile(path, 'utf8')
    return ext === '.html' || ext === '.htm' ? stripHtml(text) : text
  }
  if (ext === '.pdf') {
    const { PDFParse } = await import('pdf-parse')
    const parser = new PDFParse({ data: await readFile(path) })
    try {
      return (await parser.getText()).text
    } finally {
      await parser.destroy()
    }
  }
  if (ext === '.docx') {
    const mammoth = await import('mammoth')
    const result = await mammoth.extractRawText({ path })
    return result.value
  }
  return null
}

function stripHtml(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>|<\/(p|div|h\d|li|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\n{3,}/g, '\n\n')
}
