import { appendFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Plugin } from 'vite'

// Vite includes LICENSE in the inventory, but not NOTICE or the d3 license
// referenced by ECharts' LICENSE. Keep these with both distributed builds.
export function chartNotices(file:string):Plugin {
  return {
    name:'chart-notices',
    async writeBundle({dir}) {
      const notes=await Promise.all(['NOTICE','licenses/LICENSE-d3'].map(name=>
        readFile(join('node_modules/echarts',name),'utf8')))
      await appendFile(join(dir!,file),'\n## Apache ECharts – additional notices\n\n'+notes.join('\n')+'\n')
      const license=await readFile('LICENSE','utf8')
      await appendFile(join(dir!,file),'\n## NBIM2 – AGPL-3.0-only\n\nSource: https://github.com/Nyarlathotep233/NBIM2-OpenSource\n\n'+license)
      const codecs=await readFile('docs/codec-notices.txt','utf8')
      await appendFile(join(dir!,file),'\n## Model decoders – additional notices\n\n'+codecs)
    }
  }
}
