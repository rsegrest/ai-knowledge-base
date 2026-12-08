import { app } from 'electron'
import { cpSync, existsSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'

/** Lowercase, no spaces, on every OS: ~/.config/ai-knowledge-base, ~/Library/Application Support/ai-knowledge-base, %APPDATA%\ai-knowledge-base */
export const USER_DATA_DIR = 'ai-knowledge-base'
/** Electron's default, named after productName. Used by builds before 0.1.0 was finished. */
const LEGACY_DIR = 'AI Knowledge Base'

/**
 * Must run before app 'ready'. Points userData at the lowercase folder and moves an
 * older "AI Knowledge Base" folder (settings, keys, chat history) into it once.
 */
export function setupUserData(): void {
  const appData = app.getPath('appData')
  const target = join(appData, USER_DATA_DIR)
  const legacy = join(appData, LEGACY_DIR)
  if (existsSync(legacy) && !existsSync(target)) {
    try {
      renameSync(legacy, target)
    } catch {
      try {
        cpSync(legacy, target, { recursive: true })
        rmSync(legacy, { recursive: true, force: true })
      } catch {
        /* Leave the old folder; the app starts fresh rather than failing to launch. */
      }
    }
  }
  app.setPath('userData', target)
}
