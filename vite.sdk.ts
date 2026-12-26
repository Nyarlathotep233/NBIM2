import { defineConfig } from 'vite'
import { chartNotices } from './vite.notice'

// Deploy this folder as a unit. Heavy optional modules (walking, tiles) load on demand.
export default defineConfig({
  plugins:[chartNotices('.vite/license.md')],
  // Keep decoder JS and WASM as relative files. Library mode inlines them
  // into data: URLs that are blocked by connect-src in the standalone player.
  base:'./',
  define:{'process.env.NODE_ENV':JSON.stringify('production')},
  build: {
    outDir: 'dist/esm',
    assetsDir:'',
    modulePreload:false,
    rolldownOptions:{
      input:{sdk:'web/sdk.ts',player:'web/player.ts'},preserveEntrySignatures:'strict',
      output:{entryFileNames:'[name].js'}
    },
    license: true
  }
})
