import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'
import { loadFlavor } from './scripts/flavor'

export default defineConfig({
  define: {
    __BUILD_FLAVOR__: JSON.stringify('oss'),
    __FLAVOR_BUNDLE__: JSON.stringify(loadFlavor('oss', process.cwd(), {}))
  },
  resolve: { alias: { '@shared': resolve('src/shared') } },
  test: { include: ['tests/**/*.test.ts'] }
})
