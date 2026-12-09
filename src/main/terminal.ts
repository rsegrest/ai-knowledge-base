import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import type { IPty } from 'node-pty'

/**
 * Integrated terminal sessions. node-pty is loaded on first use so a missing or broken native
 * build only disables the terminal, never the rest of the app.
 */

export interface TerminalStart {
  cwd: string | null
  cols: number
  rows: number
}

export type TerminalSend = (channel: 'terminal:data' | 'terminal:exit', payload: unknown) => void

const sessions = new Map<string, IPty>()

/** The user's own shell. On macOS and Linux it runs as a login shell so PATH matches their Terminal app. */
export function defaultShell(platform = process.platform, env = process.env): { file: string; args: string[] } {
  if (platform === 'win32') {
    const pwsh = ['C:\\Program Files\\PowerShell\\7\\pwsh.exe']
    const found = pwsh.find((p) => existsSync(p))
    return { file: found ?? 'powershell.exe', args: ['-NoLogo'] }
  }
  const shell = env.SHELL && existsSync(env.SHELL) ? env.SHELL : platform === 'darwin' ? '/bin/zsh' : '/bin/bash'
  return { file: shell, args: ['-l'] }
}

export async function startTerminal(id: string, opts: TerminalStart, send: TerminalSend): Promise<{ shell: string; cwd: string }> {
  let pty: typeof import('node-pty')
  try {
    pty = await import('node-pty')
  } catch (err) {
    throw new Error(`The terminal isn't available in this build (${(err as Error).message}).`)
  }
  const cwd = opts.cwd && existsSync(opts.cwd) ? opts.cwd : homedir()
  const { file, args } = defaultShell()
  const env = { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'ai-knowledge-base' } as Record<string, string>
  // Don't leak Electron's own variables into the user's shell.
  delete env.ELECTRON_RUN_AS_NODE
  delete env.ELECTRON_RENDERER_URL
  const p = pty.spawn(file, args, {
    name: 'xterm-256color',
    cols: Math.max(2, opts.cols),
    rows: Math.max(1, opts.rows),
    cwd,
    env,
    useConpty: true
  })
  sessions.set(id, p)
  p.onData((data) => send('terminal:data', { id, data }))
  p.onExit(({ exitCode }) => {
    sessions.delete(id)
    send('terminal:exit', { id, exitCode })
  })
  return { shell: file, cwd }
}

export function writeTerminal(id: string, data: string): void {
  sessions.get(id)?.write(data)
}

export function resizeTerminal(id: string, cols: number, rows: number): void {
  try {
    sessions.get(id)?.resize(Math.max(2, cols), Math.max(1, rows))
  } catch {
    /* the shell may have just exited */
  }
}

export function killTerminal(id: string): void {
  const p = sessions.get(id)
  sessions.delete(id)
  try {
    p?.kill()
  } catch {
    /* already gone */
  }
}

export function killAllTerminals(): void {
  for (const id of [...sessions.keys()]) killTerminal(id)
}
