#!/usr/bin/env node
// Builds and packages a flavor: node scripts/dist-flavor.mjs <flavor> [electron-builder args...]
// Example: node scripts/dist-flavor.mjs acme --win
// Uses <flavor>-overlay/electron-builder.yml (or $FLAVOR_DIR/electron-builder.yml) when present,
// and the overlay's branding/ folder (icons) as electron-builder's buildResources.
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

const args = process.argv.slice(2)
const flavor = args.find((a) => !a.startsWith('-'))
const rest = args.filter((a) => a !== flavor)
if (!flavor) {
  console.error('Usage: node scripts/dist-flavor.mjs <flavor> [electron-builder args...]')
  process.exit(1)
}
const dir = process.env.FLAVOR_DIR ? resolve(process.env.FLAVOR_DIR) : resolve(`${flavor}-overlay`)
const env = { ...process.env, BUILD_FLAVOR: flavor, CSC_IDENTITY_AUTO_DISCOVERY: process.env.CSC_IDENTITY_AUTO_DISCOVERY ?? 'false' }
const run = (cmd, args) => {
  const r = spawnSync(cmd, args, { stdio: 'inherit', env, shell: process.platform === 'win32' })
  if (r.status !== 0) process.exit(r.status ?? 1)
}
run('npm', ['run', 'build'])
if (rest.includes('--build-only')) process.exit(0)
const config = join(dir, 'electron-builder.yml')
const branding = join(dir, 'branding')
run('npx', [
  'electron-builder',
  ...(existsSync(config) ? ['--config', config] : []),
  // Resolve icons from the overlay wherever it lives, not relative to this repo.
  ...(existsSync(branding) ? [`-c.directories.buildResources=${branding}`] : []),
  ...rest
])
