import { chromium } from 'playwright'
import { mkdir, writeFile } from 'node:fs/promises'
import { strict as assert } from 'node:assert'
import { join } from 'node:path'

const root = 'http://127.0.0.1:7416/'
const sample = process.env.SAMPLE || 'DigitalHub2'
const folder = join('.lab','evidence',process.env.RUN || 'render',sample)
await mkdir(folder,{recursive:true})
const count=Number(process.env.CYCLES || 2)
const combos = ['three/webgpu','babylon/webgpu','three/webgl2','babylon/webgl2']
const quick = process.argv.includes('--quick')
const results = []
const viewport = {width:1440, height:900}

async function one(combo) {
  const [engine,backend] = combo.split('/')
  const browser = await chromium.launch({channel:'chrome', headless:true})
  try {
    const diag = await browser.newBrowserCDPSession()
    const {gpu}=await diag.send('SystemInfo.getInfo')
    const ctx = await browser.newContext({viewport,deviceScaleFactor:1,locale:'zh-CN'})
    const page = await ctx.newPage()
    const client = await ctx.newCDPSession(page)
    const warnings=new Set(),errors=new Set(), requests=[]
    page.on('console',m=> {
      if (m.type()==='warning' || m.type()==='error') (m.type()==='error'?errors:warnings).add(m.text().slice(0,500))
    })
    page.on('pageerror', e=>errors.add(e.message))
    page.on('response',r=>{
      const u = new URL(r.url())
      if (u.pathname.startsWith('/api/') || r.status()>=400) requests.push([r.request().method(),u.pathname.replace(/[a-f\d-]{36}/ig,':id'),r.status()])
      if (u.origin!==new URL(root).origin) errors.add('External request: '+u.origin)
    })
    const url=root+'?study=render&engine='+engine+'&backend='+backend
    await page.goto(url)
    await page.locator('[data-sample="'+sample+'"]').click()
    const ready = page.locator('#studio[data-status=ready]')
    const failure = page.locator('#error:visible')
    const check = async loc => {
      await loc.or(failure).first().waitFor({state:'visible',timeout:40000})
      if (await failure.count()) throw Error(await failure.innerText())
      await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))))
    }
    const label=engine+'-'+backend
    const data = async()=>JSON.parse(await page.locator('#metrics').textContent())
    const capture = async suffix => page.screenshot({path:join(folder,label+suffix+'.png')})
    const b={engine,backend,chrome:browser.version(),viewport,devices:gpu.devices.map(d=>d.deviceString),driverVersion:gpu.devices[0].driverVersion,webgpu:gpu.featureStatus.webgpu,trials:[]}
    try {
      await check(ready)
      await capture('')
      const first=await data()
      assert.equal(first.stats.backend,backend)
      assert.ok(!/SwiftShader|llvmpipe|Microsoft Basic Render/i.test(first.stats.engineDevice),first.stats.engineDevice)
      b.initial=first
      const mid={x:Math.round(viewport.width*.49), y:Math.round((viewport.height-86)*.43+54)}
      await page.mouse.click(mid.x,mid.y)
      await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>done())))
      b.pickPoint=mid
      b.hit=await page.locator('#feedback:visible').count()?await page.locator('#feedback').textContent():null
      await capture('-picked')
      await page.locator('#slice').click()
      await check(ready)
      await capture('-section')
      if (Number(process.env.RELOADS)) {
        b.lifetime=[]
        for (let i=0; i<Number(process.env.RELOADS); i++) {
          for (const phase of ['empty','ready']) {
            await page.locator('#cycle').click()
            await check(page.locator('#studio[data-status='+phase+']'))
            await client.send('HeapProfiler.collectGarbage')
            const heap=await client.send('Runtime.getHeapUsage')
            const dom=await client.send('Memory.getDOMCounters')
            const stats=await data()
            assert.equal(stats.meshes,phase==='empty'?0:first.stats.meshes)
            b.lifetime.push({i,phase,stats,heap,dom})
          }
        }
        console.log('reopen',label,b.lifetime.filter(m=>m.phase==='empty').map(m=>
          [m.stats.geometries,m.stats.textures,Math.round(m.heap.usedSize/1024),Math.round(m.heap.backingStorageSize/1024)]))
      }
      if (!quick) {
        for (let i=0;i<count;i++) {
          if(i===0)await client.send('Network.clearBrowserCache')
          await page.reload()
          await check(ready)
          const before = await client.send('Runtime.getHeapUsage')
          await page.locator('#run').click()
          await check(page.locator('#studio[data-status=complete]'))
          const run=await data()
          const after=await client.send('Runtime.getHeapUsage')
          const transfer = await page.evaluate(()=>performance.getEntriesByType('resource').reduce((sum,e)=>sum+(e.transferSize||0),0))
          b.trials.push({cycle:i+1,cache:i?'revisit':'http-cleared',...run,before,after,transfer})
          console.log(label,i+1,run.readyAt,run.frames.p50,run.frames.p95,run.pick.p95,run.update.p95,run.selected.filter(Boolean).length)
        }
      }
      if (Number(process.env.SOAK)) {
        b.soak=[]
        await page.reload()
        await check(ready)
        const start = Date.now()
        for (let n=0;n<Number(process.env.SOAK);n++) {
          await page.locator('#run').click()
          await check(page.locator('#studio[data-status=complete]'))
          const {frames,stats,selected,pick,update}=await data()
          if(n)assert.deepEqual(selected,b.soak[0].selected)
          await client.send('HeapProfiler.collectGarbage')
          b.soak.push({seconds:(Date.now()-start)/1000,frames,stats,selected,pick,update,
            heap:await client.send('Runtime.getHeapUsage'),dom:await client.send('Memory.getDOMCounters')})
        }
        console.log('soak',label,b.soak.at(-1).seconds,'s',b.soak[0].heap.usedSize,b.soak.at(-1).heap.usedSize)
      }
      b.accessibility=await page.locator('main').ariaSnapshot()
    } catch(err) {
      errors.add(err.message.slice(0,500))
      await capture('-failure').catch(e=>errors.add(e.message))
    }
    b.requests=requests
    b.errors=Array.from(errors); b.warnings=Array.from(warnings)
    console.log(label,b.initial?.stats,b.hit,b.errors.slice(0,2),b.warnings.slice(0,2))
    return b
  } finally { await browser.close() }
}
for (const combo of combos) {
  results.push(await one(combo))
  await writeFile(join(folder,'report.json'),JSON.stringify(results,null,2))
}
if (results.some(r=>r.errors.length)) process.exitCode=1
