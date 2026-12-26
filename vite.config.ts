import { readFile } from 'node:fs/promises'
import { defineConfig } from 'vite'
import { chartNotices } from './vite.notice'

export default defineConfig({
  plugins:[chartNotices('assets/license.md'), {
    name:'sample-notices',
    async buildStart() {
      const notes=await Promise.all(['docs/samples.md','docs/DigitalHub.LICENSE'].map(file=>readFile(file,'utf8')))
      this.emitFile({type:'asset',fileName:'assets/sample-notices.txt',source:notes.join('\n\n')})
    }
  }],
  build: {
    license:{fileName:'assets/license.md'},
    rolldownOptions: {
      input: ['index.html', 'host.html', 'web/sdk.ts'],
      preserveEntrySignatures: 'strict',
      output: {entryFileNames: chunk => chunk.name==='sdk'?'assets/sdk.js':'assets/[name]-[hash].js'}
    }
  }
})
