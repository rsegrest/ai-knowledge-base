import { describe, expect, it } from 'vitest'
import { defaultShell } from '../src/main/terminal'

describe('terminal shell choice', () => {
  it("uses the user's shell as a login shell on macOS and Linux", () => {
    expect(defaultShell('linux', { SHELL: '/bin/sh' })).toEqual({ file: '/bin/sh', args: ['-l'] })
  })
  it('falls back when SHELL is missing or wrong', () => {
    expect(defaultShell('linux', {}).file).toBe('/bin/bash')
    expect(defaultShell('darwin', { SHELL: '/nope/zsh' }).file).toBe('/bin/zsh')
  })
  it('uses PowerShell on Windows', () => {
    expect(defaultShell('win32', {}).file).toMatch(/pwsh\.exe|powershell\.exe/)
  })
})
