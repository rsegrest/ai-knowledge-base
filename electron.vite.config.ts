import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { loadFlavor } from './scripts/flavor'

// BUILD_FLAVOR picks the presets, branding, contact channels, model catalog and policy defaults.
// "oss" (the default) uses config/oss/; see scripts/flavor.ts for private overlays.
const flavorId = process.env.BUILD_FLAVOR || 'oss'
const bundle = loadFlavor(flavorId)
const define = {
  __BUILD_FLAVOR__: JSON.stringify(flavorId),
  __FLAVOR_BUNDLE__: JSON.stringify(bundle)
}

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    define,
    resolve: { alias: { '@shared': resolve('src/shared') } },
    // node:sqlite is newer than the Node that runs the build, so it isn't in the default builtin list.
    build: { rolldownOptions: { external: ['node:sqlite'] } }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    define,
    resolve: { alias: { '@shared': resolve('src/shared') } },
    // Sandboxed preload scripts must be CommonJS; .cjs because package.json says "type": "module".
    build: { rolldownOptions: { output: { format: 'cjs', entryFileNames: '[name].cjs' } } }
  },
  renderer: {
    define,
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src'),
        '@shared': resolve('src/shared')
      }
    },
    plugins: [react()]
  }
})
