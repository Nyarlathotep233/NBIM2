// Grant just this browser's isolated project a read-only directory for this run.
import { chromium } from 'playwright'
import { mkdir, writeFile, unlink, realpath } from 'node:fs/promises'
import { strict as assert } from 'node:assert'
import { basename, dirname, join } from 'node:path'
const entry = await realpath(process.argv[2])
const base = 'http://127.0.0.1:7416'
const folder = join('.lab','evidence',process.env.RUN || 'tiles')
await mkdir(folder,{recursive:true})
await mkdir('.lab/tiles',{recursive:true})
const browser = await chromium.launch({channel:'chrome', headless:true})
const reports = []
let grant
try {
  const context = await browser.newContext({viewport:{width:1440,height:900},deviceScaleFactor:1,locale:'zh-CN'})
  const setup = await context.newPage()
  await setup.goto(base+'/?study=render')
  const init = setup.waitForResponse(r=>r.url()===base+'/api/workspaces')
  await setup.locator('[data-sample=Architectural]').click()
  const {project} = await (await init).json()
  assert.match(project,/^[a-f\d-]{36}$/)
  await setup.close()
  const path = join('.lab','tiles',project+'.json')
  await writeFile(path, JSON.stringify({root:dirname(entry),entry:basename(entry)}),{flag:'wx'})
  grant=path
  for(const engine of (process.env.ENGINE?[process.env.ENGINE]:['three','babylon'])) {
    for(const backend of (process.env.BACKEND?[process.env.BACKEND]:['webgpu','webgl2'])) {
      const tag=engine+'-'+backend
      const p=await context.newPage()
      const rtc=process.argv.includes('--rtc')?'feature':'native'
      const near=process.argv.includes('--near')
      const log={engine,backend,rtc,near,chrome:browser.version(),ok:{},bad:{},external:0,errors:[],measures:[]}
      const errors=new Set()
      const sanitize=s=>s.replace(/(https?|blob):\S+/g,'[url]').replace(/[\w.-]+\.(json|b3dm)/ig,'[file]').slice(0,200)
      p.on('console',msg=>{if(msg.type()==='error') errors.add(sanitize(msg.text()))})
      p.on('pageerror',err=>errors.add(sanitize(err.message)))
      p.on('response',r=>{
        const url = new URL(r.url())
        if (!r.url().startsWith(base+'/') && !/^(data|blob):/.test(r.url())) log.external++
        if (url.pathname.includes('/tiles/')) {
          const format = url.pathname.endsWith('.json')?'json':'b3dm'
          const map = r.ok() ? log.ok:log.bad
          map[format] = (map[format] || 0) + 1
        }
      })
      try {
        await p.goto(base+'/?study=tiles&engine='+engine+'&backend='+backend+'&rtc='+rtc+(near?'&near':''))
        await p.locator('main[data-status=running],#error:visible').waitFor({timeout:20000})
        if (await p.locator('#error:visible').count()) throw Error(await p.locator('#error').innerText())
        const measure=async phase=>{
          const m=await p.locator('#metrics').textContent()
          const report={phase,...JSON.parse(m)}
          log.measures.push(report)
          console.log(tag,phase,'loaded',report.loaded,'visible',report.visible,'released',report.released,'failed',report.failed,'audit',report.audit)
        }
        for (const phase of (process.argv.includes('--travel')?['start','move','home']:['start'])) {
          if(phase!=='start')await p.locator('#'+phase).click()
          const start=Date.now()
          await p.waitForFunction(t=>{
            const m=JSON.parse(document.querySelector('#metrics').textContent)
            return Date.now()-t>1200 && m.ms-m.lastChange>900 && (m.progress>=1 || m.failed || (m.requests===0 && m.ms>3500))
          },start,{timeout:30000}).catch(e=>{if(e.name==='TimeoutError')log.timeout=phase;else throw e})
          await measure(phase)
          // Only for local visual checks. No raw tile paths/coordinates in the numerical report.
          await p.screenshot({path:join(folder,tag+'-'+phase+'.png')})
        }
        await p.locator('#release').click()
        await p.locator('main[data-status=released]').waitFor({timeout:6000})
        await measure('disposed')
      } catch (e) { errors.add(sanitize(e.message)) }
      await p.close()
      log.errors=[...errors].slice(0,6)
      if(log.errors.length)console.log(tag,log.errors.slice(0,2))
      reports.push(log)
      await writeFile(join(folder,'report.json'),JSON.stringify(reports,null,2))
    }
  }
} finally {
  if(grant) await unlink(grant)
  await browser.close()
}
if(reports.some(r=>r.external||r.errors.length||r.timeout||r.measures.at(-1)?.live||!r.measures[0]?.visible||!r.measures[0].audit.tested||
  r.measures.some(m=>m.failed||m.audit.outside||m.audit.untested||m.roundTripM>.001))) process.exitCode=1
